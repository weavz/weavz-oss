import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>
type BflMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const API_BASE_URL = 'https://api.bfl.ai'
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(value: string): unknown {
  if (!value.trim()) return undefined
  try {
    return JSON.parse(value)
  } catch {
    return value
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
    output[key] = value
  }
  return output
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}".`)
}

function bflToken(auth: unknown): string {
  return secretTextValue(auth, 'Black Forest Labs API key')
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Black Forest Labs API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Black Forest Labs API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  return withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
}

function requestUrl(path: string, query?: JsonRecord): URL {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    url.searchParams.set(key, String(value))
  }
  return url
}

async function bflRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: BflMethod; query?: JsonRecord; body?: JsonRecord } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method,
    redirect: 'manual',
    headers: {
      'x-key': bflToken(auth),
      Accept: 'application/json',
      ...(options.body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body && method !== 'GET' ? JSON.stringify(options.body) : undefined,
  })
  if (response.status >= 300 && response.status < 400) throw new Error(`Black Forest Labs request redirected (${response.status}).`)
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Black Forest Labs API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

async function bflPollingRequest<T = unknown>(auth: unknown, pollingUrl: string): Promise<T> {
  const url = new URL(pollingUrl)
  if (url.protocol !== 'https:' || (url.hostname !== 'api.bfl.ai' && !url.hostname.endsWith('.bfl.ai'))) {
    throw new Error('Polling URL must be an HTTPS Black Forest Labs API URL.')
  }
  const response = await fetch(url.toString(), {
    method: 'GET',
    redirect: 'manual',
    headers: {
      'x-key': bflToken(auth),
      Accept: 'application/json',
    },
  })
  if (response.status >= 300 && response.status < 400) throw new Error(`Black Forest Labs request redirected (${response.status}).`)
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) {
    throw new Error(`Black Forest Labs polling error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

async function fileBase64(file: unknown, defaultFilename: string): Promise<string | undefined> {
  if (file === undefined || file === null || file === '') return undefined
  const resolved = await resolveFileInput(file, { defaultFilename })
  return resolved.base64
}

async function imageValue(file: unknown, directValue: unknown, defaultFilename: string): Promise<unknown> {
  return (await fileBase64(file, defaultFilename)) ?? directValue
}

function mergeExtra(base: JsonRecord, extra: unknown): JsonRecord {
  return cleanObject({ ...base, ...jsonObject(extra, 'Additional Fields') })
}

const outputFormatProp = Property.StaticDropdown({
  displayName: 'Output Format',
  required: false,
  options: {
    options: [
      { label: 'PNG', value: 'png' },
      { label: 'JPEG', value: 'jpeg' },
    ],
  },
})

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional official Black Forest Labs request fields to merge into the request.',
  required: false,
})

const promptProp = Property.LongText({ displayName: 'Prompt', required: true })

const webhookUrlProp = Property.ShortText({
  displayName: 'Webhook URL',
  description: 'Optional callback URL supported by BFL generation endpoints. Verify callbacks in your own receiver.',
  required: false,
})

function flux2Action(name: string, displayName: string, path: string, includeFlexFields = false) {
  return createAction({
    name,
    displayName,
    description: `Submit a ${displayName} image generation or edit task.`,
    requireAuth: true,
    props: {
      prompt: promptProp,
      inputImage: Property.LongText({ displayName: 'Input Image', description: 'Optional image URL or base64 string.', required: false }),
      inputImageFile: Property.File({ displayName: 'Input Image File', required: false }),
      inputImage2: Property.LongText({ displayName: 'Input Image 2', required: false }),
      inputImage3: Property.LongText({ displayName: 'Input Image 3', required: false }),
      width: Property.Number({ displayName: 'Width', required: false }),
      height: Property.Number({ displayName: 'Height', required: false }),
      seed: Property.Number({ displayName: 'Seed', required: false }),
      promptUpsampling: includeFlexFields ? Property.Checkbox({ displayName: 'Prompt Upsampling', required: false, defaultValue: false }) : Property.Checkbox({ displayName: 'Prompt Upsampling', required: false, defaultValue: false }),
      guidance: includeFlexFields ? Property.Number({ displayName: 'Guidance', required: false }) : Property.Number({ displayName: 'Guidance', required: false }),
      steps: includeFlexFields ? Property.Number({ displayName: 'Steps', required: false }) : Property.Number({ displayName: 'Steps', required: false }),
      safetyTolerance: Property.Number({ displayName: 'Safety Tolerance', required: false }),
      outputFormat: outputFormatProp,
      webhookUrl: webhookUrlProp,
      additionalFields: additionalFieldsProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return bflRequest(context.auth, path, {
        method: 'POST',
        body: mergeExtra({
          prompt: props.prompt,
          input_image: await imageValue(props.inputImageFile, props.inputImage, 'bfl-input-image'),
          input_image_2: props.inputImage2,
          input_image_3: props.inputImage3,
          width: props.width,
          height: props.height,
          seed: props.seed,
          prompt_upsampling: includeFlexFields ? props.promptUpsampling : undefined,
          guidance: includeFlexFields ? props.guidance : undefined,
          steps: includeFlexFields ? props.steps : undefined,
          safety_tolerance: props.safetyTolerance,
          output_format: props.outputFormat,
          webhook_url: props.webhookUrl,
        }, props.additionalFields),
      })
    },
  })
}

const flux2ProAction = flux2Action('submit_flux_2_pro', 'FLUX.2 Pro', '/v1/flux-2-pro')
const flux2MaxAction = flux2Action('submit_flux_2_max', 'FLUX.2 Max', '/v1/flux-2-max')
const flux2FlexAction = flux2Action('submit_flux_2_flex', 'FLUX.2 Flex', '/v1/flux-2-flex', true)

const fluxUltraAction = createAction({
  name: 'submit_flux_pro_ultra',
  displayName: 'Submit FLUX 1.1 Pro Ultra',
  description: 'Submit a FLUX 1.1 Pro Ultra image generation task.',
  requireAuth: true,
  props: {
    prompt: promptProp,
    aspectRatio: Property.ShortText({ displayName: 'Aspect Ratio', required: false, defaultValue: '16:9' }),
    promptUpsampling: Property.Checkbox({ displayName: 'Prompt Upsampling', required: false, defaultValue: false }),
    raw: Property.Checkbox({ displayName: 'Raw Mode', required: false, defaultValue: false }),
    imagePrompt: Property.LongText({ displayName: 'Image Prompt', description: 'Optional URL or base64 image prompt.', required: false }),
    imagePromptFile: Property.File({ displayName: 'Image Prompt File', required: false }),
    imagePromptStrength: Property.Number({ displayName: 'Image Prompt Strength', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    safetyTolerance: Property.Number({ displayName: 'Safety Tolerance', required: false }),
    outputFormat: outputFormatProp,
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return bflRequest(context.auth, '/v1/flux-pro-1.1-ultra', {
      method: 'POST',
      body: mergeExtra({
        prompt: props.prompt,
        aspect_ratio: props.aspectRatio,
        prompt_upsampling: props.promptUpsampling,
        raw: props.raw,
        image_prompt: await imageValue(props.imagePromptFile, props.imagePrompt, 'bfl-image-prompt'),
        image_prompt_strength: props.imagePromptStrength,
        seed: props.seed,
        safety_tolerance: props.safetyTolerance,
        output_format: props.outputFormat,
        webhook_url: props.webhookUrl,
      }, props.additionalFields),
    })
  },
})

const fluxDevAction = createAction({
  name: 'submit_flux_dev',
  displayName: 'Submit FLUX Dev',
  description: 'Submit a FLUX.1 Dev image generation task.',
  requireAuth: true,
  props: {
    prompt: promptProp,
    imagePrompt: Property.LongText({ displayName: 'Image Prompt', description: 'Optional URL or base64 image prompt.', required: false }),
    imagePromptFile: Property.File({ displayName: 'Image Prompt File', required: false }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    steps: Property.Number({ displayName: 'Steps', required: false }),
    guidance: Property.Number({ displayName: 'Guidance', required: false }),
    promptUpsampling: Property.Checkbox({ displayName: 'Prompt Upsampling', required: false, defaultValue: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    safetyTolerance: Property.Number({ displayName: 'Safety Tolerance', required: false }),
    outputFormat: outputFormatProp,
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return bflRequest(context.auth, '/v1/flux-dev', {
      method: 'POST',
      body: mergeExtra({
        prompt: props.prompt,
        image_prompt: await imageValue(props.imagePromptFile, props.imagePrompt, 'bfl-image-prompt'),
        width: props.width,
        height: props.height,
        steps: props.steps,
        guidance: props.guidance,
        prompt_upsampling: props.promptUpsampling,
        seed: props.seed,
        safety_tolerance: props.safetyTolerance,
        output_format: props.outputFormat,
        webhook_url: props.webhookUrl,
      }, props.additionalFields),
    })
  },
})

const submitModelRequestAction = createAction({
  name: 'submit_model_request',
  displayName: 'Submit Model Request',
  description: 'Submit a JSON body to any current BFL model endpoint, including newly released FLUX endpoints.',
  requireAuth: true,
  props: {
    endpoint: Property.StaticDropdown({
      displayName: 'Endpoint',
      required: true,
      defaultValue: '/v1/flux-2-pro',
      options: {
        options: [
          { label: 'FLUX.2 Pro', value: '/v1/flux-2-pro' },
          { label: 'FLUX.2 Pro Preview', value: '/v1/flux-2-pro-preview' },
          { label: 'FLUX.2 Max', value: '/v1/flux-2-max' },
          { label: 'FLUX.2 Flex', value: '/v1/flux-2-flex' },
          { label: 'FLUX.2 Klein 4B', value: '/v1/flux-2-klein-4b' },
          { label: 'FLUX.2 Klein 9B', value: '/v1/flux-2-klein-9b' },
          { label: 'FLUX.1 Pro 1.1', value: '/v1/flux-pro-1.1' },
          { label: 'FLUX.1 Pro 1.1 Ultra', value: '/v1/flux-pro-1.1-ultra' },
          { label: 'FLUX.1 Dev', value: '/v1/flux-dev' },
          { label: 'FLUX Kontext Pro', value: '/v1/flux-kontext-pro' },
          { label: 'FLUX Kontext Max', value: '/v1/flux-kontext-max' },
        ],
      },
    }),
    body: Property.Json({ displayName: 'Request Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return bflRequest(context.auth, String(props.endpoint), { method: 'POST', body: jsonObject(props.body, 'Request Body') })
  },
})

const eraseObjectAction = createAction({
  name: 'erase_object',
  displayName: 'Erase Object',
  description: 'Erase an object or masked region with FLUX tools erase.',
  requireAuth: true,
  props: {
    image: Property.LongText({ displayName: 'Image', description: 'Image URL or base64.', required: false }),
    imageFile: Property.File({ displayName: 'Image File', required: false }),
    mask: Property.LongText({ displayName: 'Mask', description: 'Mask URL or base64.', required: false }),
    maskFile: Property.File({ displayName: 'Mask File', required: false }),
    dilatePixels: Property.Number({ displayName: 'Dilate Pixels', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    safetyTolerance: Property.Number({ displayName: 'Safety Tolerance', required: false }),
    outputFormat: outputFormatProp,
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return bflRequest(context.auth, '/v1/flux-tools/erase-v1', {
      method: 'POST',
      body: mergeExtra({
        image: await imageValue(props.imageFile, props.image, 'bfl-erase-image'),
        mask: await imageValue(props.maskFile, props.mask, 'bfl-erase-mask'),
        dilate_pixels: props.dilatePixels,
        seed: props.seed,
        safety_tolerance: props.safetyTolerance,
        output_format: props.outputFormat,
        webhook_url: props.webhookUrl,
      }, props.additionalFields),
    })
  },
})

const outpaintImageAction = createAction({
  name: 'outpaint_image',
  displayName: 'Outpaint Image',
  description: 'Extend an image canvas with FLUX tools outpainting.',
  requireAuth: true,
  props: {
    inputImage: Property.LongText({ displayName: 'Input Image', description: 'Image URL or base64.', required: false }),
    inputImageFile: Property.File({ displayName: 'Input Image File', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    autoCrop: Property.Checkbox({ displayName: 'Auto Crop', required: false, defaultValue: false }),
    referenceOffsetX: Property.Number({ displayName: 'Reference Offset X', required: false }),
    referenceOffsetY: Property.Number({ displayName: 'Reference Offset Y', required: false }),
    mode: Property.ShortText({ displayName: 'Mode', required: false }),
    safetyTolerance: Property.Number({ displayName: 'Safety Tolerance', required: false }),
    outputFormat: outputFormatProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return bflRequest(context.auth, '/v1/flux-tools/outpainting-v1', {
      method: 'POST',
      body: mergeExtra({
        input_image: await imageValue(props.inputImageFile, props.inputImage, 'bfl-outpaint-image'),
        prompt: props.prompt,
        width: props.width,
        height: props.height,
        auto_crop: props.autoCrop,
        reference_offset_x: props.referenceOffsetX,
        reference_offset_y: props.referenceOffsetY,
        mode: props.mode,
        safety_tolerance: props.safetyTolerance,
        output_format: props.outputFormat,
      }, props.additionalFields),
    })
  },
})

const deblurImageAction = createAction({
  name: 'deblur_image',
  displayName: 'Deblur Image',
  description: 'Remove blur from an image with FLUX tools deblur.',
  requireAuth: true,
  props: {
    image: Property.LongText({ displayName: 'Image', description: 'Image URL or base64.', required: false }),
    imageFile: Property.File({ displayName: 'Image File', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    safetyTolerance: Property.Number({ displayName: 'Safety Tolerance', required: false }),
    outputFormat: outputFormatProp,
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return bflRequest(context.auth, '/v1/flux-tools/deblur-v1', {
      method: 'POST',
      body: mergeExtra({
        image: await imageValue(props.imageFile, props.image, 'bfl-deblur-image'),
        seed: props.seed,
        safety_tolerance: props.safetyTolerance,
        output_format: props.outputFormat,
        webhook_url: props.webhookUrl,
      }, props.additionalFields),
    })
  },
})

const virtualTryOnAction = createAction({
  name: 'virtual_try_on',
  displayName: 'Virtual Try-On',
  description: 'Run the FLUX tools virtual try-on endpoint with person and garment images.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    person: Property.LongText({ displayName: 'Person Image', description: 'Person image URL or base64.', required: false }),
    personFile: Property.File({ displayName: 'Person Image File', required: false }),
    garment: Property.LongText({ displayName: 'Garment Image', description: 'Garment image URL or base64.', required: false }),
    garmentFile: Property.File({ displayName: 'Garment Image File', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    safetyTolerance: Property.Number({ displayName: 'Safety Tolerance', required: false }),
    outputFormat: outputFormatProp,
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return bflRequest(context.auth, '/v1/flux-tools/vto-v1', {
      method: 'POST',
      body: mergeExtra({
        prompt: props.prompt,
        person: await imageValue(props.personFile, props.person, 'bfl-person-image'),
        garment: await imageValue(props.garmentFile, props.garment, 'bfl-garment-image'),
        seed: props.seed,
        safety_tolerance: props.safetyTolerance,
        output_format: props.outputFormat,
        webhook_url: props.webhookUrl,
      }, props.additionalFields),
    })
  },
})

const getResultAction = createAction({
  name: 'get_result',
  displayName: 'Get Result',
  description: 'Get a Black Forest Labs generation result by request ID.',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
  },
  async run(context) {
    const { requestId } = context.propsValue as { requestId: string }
    return bflRequest(context.auth, '/v1/get_result', { query: { id: requestId } })
  },
})

const getResultFromPollingUrlAction = createAction({
  name: 'get_result_from_polling_url',
  displayName: 'Get Result From Polling URL',
  description: 'Call the polling_url returned by BFL generation endpoints.',
  requireAuth: true,
  props: {
    pollingUrl: Property.LongText({ displayName: 'Polling URL', required: true }),
  },
  async run(context) {
    const { pollingUrl } = context.propsValue as { pollingUrl: string }
    return bflPollingRequest(context.auth, pollingUrl)
  },
})

const listFinetunesAction = createAction({
  name: 'list_finetunes',
  displayName: 'List Finetunes',
  description: 'List your Black Forest Labs finetunes.',
  requireAuth: true,
  props: {},
  async run(context) {
    return bflRequest(context.auth, '/v1/my_finetunes')
  },
})

const getFinetuneDetailsAction = createAction({
  name: 'get_finetune_details',
  displayName: 'Get Finetune Details',
  description: 'Get details for a Black Forest Labs finetune.',
  requireAuth: true,
  props: {
    finetuneId: Property.ShortText({ displayName: 'Finetune ID', required: true }),
  },
  async run(context) {
    const { finetuneId } = context.propsValue as { finetuneId: string }
    return bflRequest(context.auth, '/v1/finetune_details', { query: { finetune_id: finetuneId } })
  },
})

const deleteFinetuneAction = createAction({
  name: 'delete_finetune',
  displayName: 'Delete Finetune',
  description: 'Delete a Black Forest Labs finetune. Requires exact confirmation.',
  requireAuth: true,
  props: {
    finetuneId: Property.ShortText({ displayName: 'Finetune ID', required: true }),
    confirmDelete: Property.ShortText({ displayName: 'Confirm Delete', description: 'Type DELETE to confirm.', required: true }),
  },
  async run(context) {
    const { finetuneId, confirmDelete } = context.propsValue as { finetuneId: string; confirmDelete: string }
    requireConfirmation(confirmDelete, 'DELETE')
    return bflRequest(context.auth, '/v1/delete_finetune', { method: 'POST', body: { finetune_id: finetuneId } })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Black Forest Labs API endpoint. Non-GET calls require confirmation.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET').toUpperCase() as BflMethod
    if (MUTATION_METHODS.has(method) && props.confirmMutation !== true) {
      throw new Error('Confirm Mutation must be checked for non-GET Black Forest Labs API calls.')
    }
    return bflRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

function fingerprint(value: unknown): string {
  return JSON.stringify(value)
}

const resultStatusChangedTrigger = createTrigger({
  name: 'result_status_changed',
  displayName: 'Result Status Changed',
  description: 'Triggers when a Black Forest Labs result payload changes for a request ID.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', required: true }),
  },
  sampleData: { id: 'request-id', status: 'Ready', result: { sample: 'https://example.com/image.png' } },
  async onEnable(context) {
    const { requestId } = context.propsValue as { requestId: string }
    const result = await bflRequest(context.auth, '/v1/get_result', { query: { id: requestId } })
    await context.store.put(`bfl:result:${requestId}`, fingerprint(result))
  },
  async onDisable(context) {
    const { requestId } = context.propsValue as { requestId: string }
    await context.store.delete(`bfl:result:${requestId}`)
  },
  async run(context) {
    const { requestId } = context.propsValue as { requestId: string }
    const result = await bflRequest(context.auth, '/v1/get_result', { query: { id: requestId } })
    const key = `bfl:result:${requestId}`
    const current = fingerprint(result)
    const previous = await context.store.get<string>(key)
    await context.store.put(key, current)
    return previous && previous !== current ? [result] : []
  },
})

const pollingUrlChangedTrigger = createTrigger({
  name: 'polling_url_result_changed',
  displayName: 'Polling URL Result Changed',
  description: 'Triggers when the result payload at a BFL polling_url changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    pollingUrl: Property.LongText({ displayName: 'Polling URL', required: true }),
  },
  sampleData: { id: 'request-id', status: 'Ready', result: { sample: 'https://example.com/image.png' } },
  async onEnable(context) {
    const { pollingUrl } = context.propsValue as { pollingUrl: string }
    const result = await bflPollingRequest(context.auth, pollingUrl)
    await context.store.put(`bfl:polling:${pollingUrl}`, fingerprint(result))
  },
  async onDisable(context) {
    const { pollingUrl } = context.propsValue as { pollingUrl: string }
    await context.store.delete(`bfl:polling:${pollingUrl}`)
  },
  async run(context) {
    const { pollingUrl } = context.propsValue as { pollingUrl: string }
    const result = await bflPollingRequest(context.auth, pollingUrl)
    const key = `bfl:polling:${pollingUrl}`
    const current = fingerprint(result)
    const previous = await context.store.get<string>(key)
    await context.store.put(key, current)
    return previous && previous !== current ? [result] : []
  },
})

export const blackForestLabs = createPiece({
  displayName: 'Black Forest Labs',
  description: 'Generate and edit images with FLUX models, FLUX tools, async polling, credits, and finetune lifecycle operations.',
  logoUrl: 'https://weavz.io/integrations/black-forest-labs.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Black Forest Labs API key sent as x-key.',
    required: true,
  }),
  actions: [
    flux2ProAction,
    flux2MaxAction,
    flux2FlexAction,
    fluxUltraAction,
    fluxDevAction,
    submitModelRequestAction,
    eraseObjectAction,
    outpaintImageAction,
    deblurImageAction,
    virtualTryOnAction,
    getResultAction,
    getResultFromPollingUrlAction,
    listFinetunesAction,
    getFinetuneDetailsAction,
    deleteFinetuneAction,
    customApiCallAction,
  ],
  triggers: [resultStatusChangedTrigger, pollingUrlChangedTrigger],
})
