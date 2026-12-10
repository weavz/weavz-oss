import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput, stripDataUrlPrefix } from '../file-inputs'
import { fetchSafePublicUrl } from '../url-safety'

type JsonObject = Record<string, unknown>
type BriaMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

const BASE_V2 = 'https://engine.prod.bria-api.com/v2'
const BASE_V1 = 'https://engine.prod.bria-api.com/v1'
const BASE_V2_IMAGE_EDIT = 'https://engine.prod.bria-api.com/v2/image/edit'
const BASE_V2_VIDEO_EDIT = 'https://engine.prod.bria-api.com/v2/video/edit'
const BASE_V2_VIDEO_SEGMENT = 'https://engine.prod.bria-api.com/v2/video/segment'
const BASE_V2_VIDEO_GENERATE = 'https://engine.prod.bria-api.com/v2/video/generate'
const BRIA_HOST = 'engine.prod.bria-api.com'

const CUSTOM_API_PREFIXES: Record<string, string[]> = {
  [BASE_V2]: ['/image/generate', '/structured_prompt/', '/image/edit', '/structured_instruction/', '/status/', '/image/generate/tailored', '/video/generate/tailored/'],
  [BASE_V2_IMAGE_EDIT]: ['/add_object_by_text', '/replace_object_by_text', '/erase_by_text', '/blend', '/reseason', '/rewrite_text', '/sketch_to_colored_image', '/restore', '/colorize', '/restyle', '/relight', '/erase', '/gen_fill', '/remove_background', '/replace_background', '/erase_foreground', '/blur_background', '/expand', '/enhance', '/increase_resolution', '/crop_foreground'],
  [BASE_V2_VIDEO_EDIT]: ['/erase', '/increase_resolution', '/remove_background', '/replace_background', '/green_screen'],
  [BASE_V2_VIDEO_SEGMENT]: ['/mask_by_prompt', '/mask_by_key_points'],
  [BASE_V2_VIDEO_GENERATE]: ['/foreground_mask'],
  [BASE_V1]: ['/product/', '/tailored-gen/', '/datasets/'],
}

function isObject(value: unknown): value is JsonObject {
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

function jsonObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (isObject(parsed)) return parsed
  }
  if (isObject(value)) return value
  throw new Error(`${label} must be a JSON object.`)
}

function jsonArray(value: unknown, label: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const parsed = typeof value === 'string' ? parseJson(value) : value
  if (Array.isArray(parsed)) return parsed
  throw new Error(`${label} must be a JSON array.`)
}

function jsonString(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') return value
  if (isObject(value) || Array.isArray(value)) return JSON.stringify(value)
  throw new Error(`${label} must be a JSON string or object.`)
}

function clean(input: JsonObject): JsonObject {
  const output: JsonObject = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    if (isObject(value) && Object.keys(value).length === 0) continue
    output[key] = value
  }
  return output
}

function mergeExtra(base: JsonObject, extra: unknown, label = 'Additional Fields'): JsonObject {
  return clean({ ...base, ...jsonObject(extra, label) })
}

function apiToken(auth: unknown): string {
  return secretTextValue(auth, 'BRIA API token')
}

function normalizePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('BRIA API path is required.')
  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed)
    if (url.hostname !== BRIA_HOST) throw new Error(`BRIA API URL must be on ${BRIA_HOST}.`)
    return `${url.pathname}${url.search}`
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

function urlFor(baseUrl: string, path: string, query?: JsonObject): URL {
  const url = new URL(`${baseUrl.replace(/\/+$/, '')}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
  return url
}

function extractError(parsed: unknown): string {
  if (isObject(parsed)) {
    if (isObject(parsed.error)) {
      const message = typeof parsed.error.message === 'string' ? parsed.error.message : undefined
      const details = typeof parsed.error.details === 'string' ? parsed.error.details : undefined
      return [message, details].filter(Boolean).join(' - ') || JSON.stringify(parsed.error)
    }
    if (typeof parsed.message === 'string') return parsed.message
  }
  return typeof parsed === 'string' ? parsed : JSON.stringify(parsed)
}

async function briaFetchUrl<T = unknown>(
  auth: unknown,
  url: URL,
  options: { method?: BriaMethod; body?: JsonObject; binary?: boolean } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const response = await fetch(url.toString(), {
    method,
    redirect: 'manual',
    headers: {
      api_token: apiToken(auth),
      'User-Agent': 'BriaPlatform/APIdocs/LLMsAgent',
      Accept: options.binary ? '*/*' : 'application/json',
      ...(options.body && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body && method !== 'GET' ? JSON.stringify(options.body) : undefined,
  })
  if (response.status >= 300 && response.status < 400) throw new Error(`BRIA request redirected (${response.status}).`)

  if (options.binary) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      const text = new TextDecoder().decode(bytes)
      throw new Error(`BRIA API error (${response.status}): ${text || response.statusText}`)
    }
    return {
      base64: bytesToBase64(bytes),
      contentType: response.headers.get('content-type') || 'application/octet-stream',
      bytes: bytes.byteLength,
    } as T
  }

  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) throw new Error(`BRIA API error (${response.status}): ${extractError(parsed) || response.statusText}`)
  if (response.status === 204 || parsed === undefined) return { success: true, status: response.status } as T
  return parsed as T
}

function briaRequest<T = unknown>(
  auth: unknown,
  baseUrl: string,
  path: string,
  options: { method?: BriaMethod; query?: JsonObject; body?: JsonObject; binary?: boolean } = {},
): Promise<T> {
  return briaFetchUrl(auth, urlFor(baseUrl, path, options.query), options)
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

async function base64FromFile(file: unknown, fallbackName: string, fallbackMimeType = 'image/png'): Promise<string | undefined> {
  if (file === undefined || file === null || file === '') return undefined
  const resolved = await resolveFileInput(file, { defaultFilename: fallbackName, defaultMimeType: fallbackMimeType })
  return resolved.base64
}

function normalizeMediaString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return stripDataUrlPrefix(trimmed)
}

async function mediaInput(props: JsonObject, options: { urlKey?: string; fileKey?: string; fallbackName?: string; fallbackMimeType?: string } = {}): Promise<string | undefined> {
  const fromFile = await base64FromFile(props[options.fileKey ?? 'imageFile'], options.fallbackName ?? 'bria-image.png', options.fallbackMimeType ?? 'image/png')
  return fromFile || normalizeMediaString(props[options.urlKey ?? 'imageUrl'])
}

async function imageArray(props: JsonObject): Promise<string[] | undefined> {
  const explicit = jsonArray(props.imagesJson, 'Images JSON')
  if (explicit) return explicit.map(item => String(item))
  const images = lines(props.imageUrls)
  const fileImage = await mediaInput(props, { urlKey: 'imageUrl', fileKey: 'imageFile', fallbackName: 'bria-reference.png' })
  if (fileImage) images.push(fileImage)
  return images.length ? images : undefined
}

async function maskInput(props: JsonObject): Promise<string | undefined> {
  return mediaInput(props, { urlKey: 'maskUrl', fileKey: 'maskFile', fallbackName: 'bria-mask.png' })
}

function lines(value: unknown): string[] {
  if (typeof value !== 'string') return []
  return value.split(/\r?\n|,/).map(item => item.trim()).filter(Boolean).map(stripDataUrlPrefix)
}

function webhookPayload(context: { payload?: unknown }): JsonObject {
  const value = context.payload
  if (isObject(value)) return value
  if (typeof value === 'string') {
    const parsed = parseJson(value)
    if (isObject(parsed)) return parsed
    return { body: value }
  }
  return { body: value }
}

function statusFromPayload(payload: JsonObject): string {
  const result = payload.result
  if (typeof payload.status === 'string') return payload.status
  if (isObject(result) && typeof result.status === 'string') return result.status
  return ''
}

async function getStatus(auth: unknown, props: JsonObject): Promise<JsonObject> {
  const statusUrl = typeof props.statusUrl === 'string' ? props.statusUrl.trim() : ''
  if (statusUrl) {
    const url = new URL(statusUrl)
    if (url.hostname !== BRIA_HOST) throw new Error(`BRIA status URL must be on ${BRIA_HOST}.`)
    return briaFetchUrl<JsonObject>(auth, url)
  }
  const requestId = typeof props.requestId === 'string' ? props.requestId.trim() : ''
  if (!requestId) throw new Error('Provide Request ID or Status URL.')
  return briaRequest<JsonObject>(auth, BASE_V2, `/status/${encodeURIComponent(requestId)}`)
}

const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields', description: 'Optional extra fields from the current BRIA API schema to merge into the request.', required: false })
const syncProp = Property.Checkbox({ displayName: 'Synchronous Response', description: 'When supported, wait for a final result instead of returning request_id and status_url.', required: false, defaultValue: false })
const webhookUrlProp = Property.ShortText({ displayName: 'Webhook URL', description: 'Optional callback URL. BRIA signs callbacks with HMAC headers that require raw-body verification outside this parsed trigger surface.', required: false })
const imageUrlProp = Property.LongText({ displayName: 'Image URL or Base64', description: 'Public image URL or raw base64 image content. Data URL prefixes are stripped before sending to BRIA.', required: false })
const imageFileProp = Property.File({ displayName: 'Image File', description: 'Optional image file to send as raw base64.', required: false })
const maskUrlProp = Property.LongText({ displayName: 'Mask URL or Base64', description: 'Optional mask URL or raw base64 mask content.', required: false })
const maskFileProp = Property.File({ displayName: 'Mask File', description: 'Optional mask image file to send as raw base64.', required: false })
const promptProp = Property.LongText({ displayName: 'Prompt', required: false })
const seedProp = Property.Number({ displayName: 'Seed', required: false })

const aspectRatioProp = Property.StaticDropdown({
  displayName: 'Aspect Ratio',
  required: false,
  defaultValue: '1:1',
  options: { options: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9'].map(value => ({ label: value, value })) },
})

const moderationProps = {
  promptContentModeration: Property.Checkbox({ displayName: 'Prompt Content Moderation', required: false }),
  visualInputContentModeration: Property.Checkbox({ displayName: 'Visual Input Content Moderation', required: false }),
  visualOutputContentModeration: Property.Checkbox({ displayName: 'Visual Output Content Moderation', required: false }),
}

const fiboProps = {
  prompt: promptProp,
  imageUrls: Property.LongText({ displayName: 'Image URLs or Base64 Values', description: 'Optional reference images, one per line or comma-separated.', required: false }),
  imageUrl: imageUrlProp,
  imageFile: imageFileProp,
  imagesJson: Property.Json({ displayName: 'Images JSON', description: 'Optional full BRIA images array. Overrides convenience image fields.', required: false }),
  structuredPrompt: Property.Json({ displayName: 'Structured Prompt JSON or String', required: false }),
  negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
  aspectRatio: aspectRatioProp,
  guidanceScale: Property.Number({ displayName: 'Guidance Scale', required: false }),
  stepsNum: Property.Number({ displayName: 'Steps Number', required: false }),
  seed: seedProp,
  sync: syncProp,
  webhookUrl: webhookUrlProp,
  ipSignal: Property.Checkbox({ displayName: 'Return IP Signal Warning', required: false }),
  ...moderationProps,
  additionalFields: additionalFieldsProp,
}

async function fiboGenerationBody(props: JsonObject): Promise<JsonObject> {
  return mergeExtra({
    prompt: props.prompt,
    images: await imageArray(props),
    structured_prompt: jsonString(props.structuredPrompt, 'Structured Prompt'),
    negative_prompt: props.negativePrompt,
    aspect_ratio: props.aspectRatio,
    guidance_scale: props.guidanceScale,
    steps_num: props.stepsNum,
    seed: props.seed,
    sync: props.sync,
    webhook_url: props.webhookUrl,
    ip_signal: props.ipSignal,
    prompt_content_moderation: props.promptContentModeration,
    visual_input_content_moderation: props.visualInputContentModeration,
    visual_output_content_moderation: props.visualOutputContentModeration,
  }, props.additionalFields)
}

function postAction(spec: { name: string; displayName: string; description: string; baseUrl: string; path: string; props: Record<string, any>; buildBody: (props: JsonObject) => Promise<JsonObject> | JsonObject }) {
  return createAction({
    name: spec.name,
    displayName: spec.displayName,
    description: spec.description,
    requireAuth: true,
    props: spec.props,
    async run(context) {
      const props = context.propsValue as JsonObject
      return briaRequest(context.auth, spec.baseUrl, spec.path, { method: 'POST', body: await spec.buildBody(props) })
    },
  })
}

const generateImage = postAction({ name: 'generate_image', displayName: 'Generate Image', description: 'Generate a BRIA FIBO image from text, a reference image, or a structured prompt.', baseUrl: BASE_V2, path: '/image/generate', props: fiboProps, buildBody: fiboGenerationBody })
const generateImageLite = postAction({ name: 'generate_image_lite', displayName: 'Generate Image Lite', description: 'Generate an image with BRIA Fibo Lite for lower-latency creative workflows.', baseUrl: BASE_V2, path: '/image/generate/lite', props: fiboProps, buildBody: fiboGenerationBody })
const generateStructuredPrompt = postAction({ name: 'generate_structured_prompt', displayName: 'Generate Structured Prompt', description: 'Generate a BRIA structured prompt for deterministic image generation.', baseUrl: BASE_V2, path: '/structured_prompt/generate', props: fiboProps, buildBody: fiboGenerationBody })
const generateStructuredPromptLite = postAction({ name: 'generate_structured_prompt_lite', displayName: 'Generate Structured Prompt Lite', description: 'Generate a BRIA Lite structured prompt for deterministic image generation.', baseUrl: BASE_V2, path: '/structured_prompt/generate/lite', props: fiboProps, buildBody: fiboGenerationBody })

const generateStructuredPromptFromDiff = postAction({
  name: 'generate_structured_prompt_from_diff',
  displayName: 'Generate Structured Prompt From Diff',
  description: 'Generate a structured prompt by comparing an original BRIA structured prompt with a user-adjusted version.',
  baseUrl: BASE_V2,
  path: '/structured_prompt/generate_from_diff',
  props: {
    structuredPrompt: Property.Json({ displayName: 'Original Structured Prompt JSON or String', required: true }),
    userAdjustedStructuredPrompt: Property.Json({ displayName: 'User Adjusted Structured Prompt JSON or String', required: true }),
    seed: seedProp,
    sync: syncProp,
    webhookUrl: webhookUrlProp,
    additionalFields: additionalFieldsProp,
  },
  buildBody: props => mergeExtra({
    structured_prompt: jsonString(props.structuredPrompt, 'Original Structured Prompt'),
    user_adjusted_structured_prompt: jsonString(props.userAdjustedStructuredPrompt, 'User Adjusted Structured Prompt'),
    seed: props.seed,
    sync: props.sync,
    webhook_url: props.webhookUrl,
  }, props.additionalFields),
})

const editImage = postAction({
  name: 'edit_image',
  displayName: 'Edit Image',
  description: 'Edit an image with BRIA FIBO Edit using text or structured instructions, optionally with a mask.',
  baseUrl: BASE_V2,
  path: '/image/edit',
  props: {
    imageUrls: Property.LongText({ displayName: 'Image URLs or Base64 Values', required: false }),
    imageUrl: imageUrlProp,
    imageFile: imageFileProp,
    imagesJson: Property.Json({ displayName: 'Images JSON', required: false }),
    instruction: Property.LongText({ displayName: 'Instruction', required: false }),
    structuredInstruction: Property.Json({ displayName: 'Structured Instruction JSON or String', required: false }),
    maskUrl: maskUrlProp,
    maskFile: maskFileProp,
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    guidanceScale: Property.Number({ displayName: 'Guidance Scale', required: false }),
    modelVersion: Property.ShortText({ displayName: 'Model Version', description: 'Optional BRIA model version. Kept free text for current API compatibility.', required: false, defaultValue: 'FIBO' }),
    stepsNum: Property.Number({ displayName: 'Steps Number', required: false }),
    seed: seedProp,
    sync: syncProp,
    webhookUrl: webhookUrlProp,
    outputType: Property.ShortText({ displayName: 'Output Type', required: false }),
    ipSignal: Property.Checkbox({ displayName: 'Return IP Signal Warning', required: false }),
    ...moderationProps,
    additionalFields: additionalFieldsProp,
  },
  buildBody: async props => mergeExtra({
    images: await imageArray(props),
    instruction: props.instruction,
    mask: await maskInput(props),
    structured_instruction: jsonString(props.structuredInstruction, 'Structured Instruction'),
    negative_prompt: props.negativePrompt,
    guidance_scale: props.guidanceScale,
    model_version: props.modelVersion,
    steps_num: props.stepsNum,
    seed: props.seed,
    sync: props.sync,
    webhook_url: props.webhookUrl,
    output_type: props.outputType,
    ip_signal: props.ipSignal,
    prompt_content_moderation: props.promptContentModeration,
    visual_input_content_moderation: props.visualInputContentModeration,
    visual_output_content_moderation: props.visualOutputContentModeration,
  }, props.additionalFields),
})

const generateStructuredInstruction = postAction({
  name: 'generate_structured_instruction',
  displayName: 'Generate Structured Instruction',
  description: 'Translate image-editing instructions and optional masks into BRIA structured instructions.',
  baseUrl: BASE_V2,
  path: '/structured_instruction/generate',
  props: {
    instruction: Property.LongText({ displayName: 'Instruction', required: true }),
    imageUrls: Property.LongText({ displayName: 'Image URLs or Base64 Values', required: false }),
    imageUrl: imageUrlProp,
    imageFile: imageFileProp,
    imagesJson: Property.Json({ displayName: 'Images JSON', required: false }),
    maskUrl: maskUrlProp,
    maskFile: maskFileProp,
    seed: seedProp,
    sync: syncProp,
    webhookUrl: webhookUrlProp,
    ipSignal: Property.Checkbox({ displayName: 'Return IP Signal Warning', required: false }),
    ...moderationProps,
    additionalFields: additionalFieldsProp,
  },
  buildBody: async props => mergeExtra({
    instruction: props.instruction,
    images: await imageArray(props),
    mask: await maskInput(props),
    seed: props.seed,
    sync: props.sync,
    webhook_url: props.webhookUrl,
    ip_signal: props.ipSignal,
    prompt_content_moderation: props.promptContentModeration,
    visual_input_content_moderation: props.visualInputContentModeration,
  }, props.additionalFields),
})

function imageOperationAction(spec: { name: string; displayName: string; description: string; path: string; extraProps?: Record<string, any>; buildBody?: (props: JsonObject) => Promise<JsonObject> | JsonObject }) {
  return postAction({
    name: spec.name,
    displayName: spec.displayName,
    description: spec.description,
    baseUrl: BASE_V2_IMAGE_EDIT,
    path: spec.path,
    props: {
      imageUrl: imageUrlProp,
      imageFile: imageFileProp,
      ...(spec.extraProps ?? {}),
      sync: syncProp,
      webhookUrl: webhookUrlProp,
      ...moderationProps,
      additionalFields: additionalFieldsProp,
    },
    buildBody: async props => {
      const image = await mediaInput(props)
      if (!image) throw new Error('Provide Image URL/Base64 or Image File.')
      const baseBody = spec.buildBody ? await spec.buildBody({ ...props, image }) : { image }
      return mergeExtra({
        ...baseBody,
        sync: props.sync,
        webhook_url: props.webhookUrl,
        prompt_content_moderation: props.promptContentModeration,
        visual_input_content_moderation: props.visualInputContentModeration,
        visual_output_content_moderation: props.visualOutputContentModeration,
      }, props.additionalFields)
    },
  })
}

const imageEditOperations = [
  imageOperationAction({ name: 'add_object_by_text', displayName: 'Add Object By Text', description: 'Add an object to an image using a natural-language BRIA instruction.', path: '/add_object_by_text', extraProps: { instruction: Property.LongText({ displayName: 'Instruction', required: true }) }, buildBody: props => ({ image: props.image, instruction: props.instruction }) }),
  imageOperationAction({ name: 'replace_object_by_text', displayName: 'Replace Object By Text', description: 'Replace an object in an image using a natural-language BRIA instruction.', path: '/replace_object_by_text', extraProps: { instruction: Property.LongText({ displayName: 'Instruction', required: true }) }, buildBody: props => ({ image: props.image, instruction: props.instruction }) }),
  imageOperationAction({ name: 'erase_object_by_text', displayName: 'Erase Object By Text', description: 'Erase an object identified by text from an image.', path: '/erase_by_text', extraProps: { objectName: Property.ShortText({ displayName: 'Object Name', required: true }) }, buildBody: props => ({ image: props.image, object_name: props.objectName }) }),
  imageOperationAction({ name: 'blend_image', displayName: 'Blend Image', description: 'Blend or harmonize image content with a BRIA instruction.', path: '/blend', extraProps: { instruction: Property.LongText({ displayName: 'Instruction', required: true }) }, buildBody: props => ({ image: props.image, instruction: props.instruction }) }),
  imageOperationAction({ name: 'reseason_image', displayName: 'Reseason Image', description: 'Change the apparent season of an image.', path: '/reseason', extraProps: { season: Property.ShortText({ displayName: 'Season', required: true }) }, buildBody: props => ({ image: props.image, season: props.season }) }),
  imageOperationAction({ name: 'rewrite_text', displayName: 'Rewrite Text', description: 'Replace visible text in an image with new text.', path: '/rewrite_text', extraProps: { newText: Property.LongText({ displayName: 'New Text', required: true }) }, buildBody: props => ({ image: props.image, new_text: props.newText }) }),
  imageOperationAction({ name: 'sketch_to_colored_image', displayName: 'Sketch To Colored Image', description: 'Turn a sketch into a colored image.', path: '/sketch_to_colored_image' }),
  imageOperationAction({ name: 'restore_image', displayName: 'Restore Image', description: 'Restore an old or damaged image.', path: '/restore' }),
  imageOperationAction({ name: 'colorize_image', displayName: 'Colorize Image', description: 'Colorize a black-and-white or low-color image.', path: '/colorize', extraProps: { color: Property.ShortText({ displayName: 'Color Hint', required: false }) }, buildBody: props => ({ image: props.image, color: props.color }) }),
  imageOperationAction({ name: 'restyle_image', displayName: 'Restyle Image', description: 'Restyle an image using a BRIA style prompt.', path: '/restyle', extraProps: { style: Property.LongText({ displayName: 'Style', required: true }) }, buildBody: props => ({ image: props.image, style: props.style }) }),
  imageOperationAction({ name: 'relight_image', displayName: 'Relight Image', description: 'Relight an image by choosing light direction and type.', path: '/relight', extraProps: { lightDirection: Property.ShortText({ displayName: 'Light Direction', required: false }), lightType: Property.ShortText({ displayName: 'Light Type', required: false }) }, buildBody: props => ({ image: props.image, light_direction: props.lightDirection, light_type: props.lightType }) }),
  imageOperationAction({ name: 'erase_with_mask', displayName: 'Erase With Mask', description: 'Erase masked image regions and reconstruct the background.', path: '/erase', extraProps: { maskUrl: maskUrlProp, maskFile: maskFileProp, maskType: Property.ShortText({ displayName: 'Mask Type', required: false }), preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }) }, buildBody: async props => ({ image: props.image, mask: await maskInput(props), mask_type: props.maskType, preserve_alpha: props.preserveAlpha }) }),
  imageOperationAction({ name: 'generative_fill', displayName: 'Generative Fill', description: 'Fill a masked image region with content generated from a prompt.', path: '/gen_fill', extraProps: { maskUrl: maskUrlProp, maskFile: maskFileProp, prompt: Property.LongText({ displayName: 'Prompt', required: true }), refinePrompt: Property.Checkbox({ displayName: 'Refine Prompt', required: false }), negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }), seed: seedProp, preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }) }, buildBody: async props => ({ image: props.image, mask: await maskInput(props), prompt: props.prompt, refine_prompt: props.refinePrompt, negative_prompt: props.negativePrompt, seed: props.seed, preserve_alpha: props.preserveAlpha }) }),
  imageOperationAction({ name: 'remove_background', displayName: 'Remove Background', description: 'Remove an image background with BRIA RMBG.', path: '/remove_background', extraProps: { preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }) }, buildBody: props => ({ image: props.image, preserve_alpha: props.preserveAlpha }) }),
  imageOperationAction({ name: 'replace_background', displayName: 'Replace Background', description: 'Replace the image background using text or reference images.', path: '/replace_background', extraProps: { mode: Property.ShortText({ displayName: 'Mode', description: 'BRIA background generation mode, such as base, high_control, or fast.', required: false }), prompt: Property.LongText({ displayName: 'Prompt', required: false }), referenceImageUrls: Property.LongText({ displayName: 'Reference Image URLs', required: false }), enhanceRefImages: Property.Checkbox({ displayName: 'Enhance Reference Images', required: false }), refinePrompt: Property.Checkbox({ displayName: 'Refine Prompt', required: false }), negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }), originalQuality: Property.Checkbox({ displayName: 'Original Quality', required: false }), forceBackgroundDetection: Property.Checkbox({ displayName: 'Force Background Detection', required: false }), seed: seedProp }, buildBody: props => ({ image: props.image, mode: props.mode, prompt: props.prompt, ref_images: lines(props.referenceImageUrls), enhance_ref_images: props.enhanceRefImages, refine_prompt: props.refinePrompt, negative_prompt: props.negativePrompt, original_quality: props.originalQuality, force_background_detection: props.forceBackgroundDetection, seed: props.seed }) }),
  imageOperationAction({ name: 'erase_foreground', displayName: 'Erase Foreground', description: 'Remove the primary foreground subject and generate the missing background.', path: '/erase_foreground', extraProps: { preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }) }, buildBody: props => ({ image: props.image, preserve_alpha: props.preserveAlpha }) }),
  imageOperationAction({ name: 'blur_background', displayName: 'Blur Background', description: 'Blur the detected background of an image.', path: '/blur_background', extraProps: { scale: Property.Number({ displayName: 'Blur Scale', required: false }), preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }) }, buildBody: props => ({ image: props.image, scale: props.scale, preserve_alpha: props.preserveAlpha }) }),
  imageOperationAction({ name: 'expand_image', displayName: 'Expand Image', description: 'Outpaint an image to a target canvas or aspect ratio.', path: '/expand', extraProps: { aspectRatio: aspectRatioProp, canvasSize: Property.Json({ displayName: 'Canvas Size JSON', required: false }), originalImageSize: Property.Json({ displayName: 'Original Image Size JSON', required: false }), originalImageLocation: Property.Json({ displayName: 'Original Image Location JSON', required: false }), prompt: Property.LongText({ displayName: 'Prompt', required: false }), negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }), seed: seedProp, preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }) }, buildBody: props => ({ image: props.image, aspect_ratio: props.aspectRatio, canvas_size: jsonObject(props.canvasSize, 'Canvas Size JSON'), original_image_size: jsonObject(props.originalImageSize, 'Original Image Size JSON'), original_image_location: jsonObject(props.originalImageLocation, 'Original Image Location JSON'), prompt: props.prompt, negative_prompt: props.negativePrompt, seed: props.seed, preserve_alpha: props.preserveAlpha }) }),
  imageOperationAction({ name: 'enhance_image', displayName: 'Enhance Image', description: 'Generatively enhance and standardize an image to BRIA 4MP output.', path: '/enhance', extraProps: { seed: seedProp, preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }) }, buildBody: props => ({ image: props.image, seed: props.seed, preserve_alpha: props.preserveAlpha }) }),
  imageOperationAction({ name: 'increase_image_resolution', displayName: 'Increase Image Resolution', description: 'Increase image resolution without generatively changing details.', path: '/increase_resolution', extraProps: { desiredIncrease: Property.Number({ displayName: 'Desired Increase', description: 'Resolution multiplier, commonly 2 or 4.', required: false, defaultValue: 2 }), preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }) }, buildBody: props => ({ image: props.image, desired_increase: props.desiredIncrease, preserve_alpha: props.preserveAlpha }) }),
  imageOperationAction({ name: 'crop_foreground', displayName: 'Crop Foreground', description: 'Remove background and crop tightly around the foreground or region of interest.', path: '/crop_foreground', extraProps: { padding: Property.Number({ displayName: 'Padding', required: false, defaultValue: 0 }), forceBackgroundDetection: Property.Checkbox({ displayName: 'Force Background Detection', required: false }), preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }) }, buildBody: props => ({ image: props.image, padding: props.padding, force_background_detection: props.forceBackgroundDetection, preserve_alpha: props.preserveAlpha }) }),
]

async function productImageFields(props: JsonObject): Promise<JsonObject> {
  const file = await base64FromFile(props.imageFile, 'bria-product.png')
  return { image_url: normalizeMediaString(props.imageUrl), file: file || normalizeMediaString(props.fileBase64) }
}

function productAction(spec: { name: string; displayName: string; description: string; baseUrl?: string; path: string; extraProps?: Record<string, any>; buildBody?: (props: JsonObject) => Promise<JsonObject> | JsonObject }) {
  return postAction({
    name: spec.name,
    displayName: spec.displayName,
    description: spec.description,
    baseUrl: spec.baseUrl ?? BASE_V1,
    path: spec.path,
    props: { imageUrl: imageUrlProp, imageFile: imageFileProp, fileBase64: Property.LongText({ displayName: 'File Base64', description: 'Raw base64 file content for BRIA V1 product endpoints.', required: false }), ...(spec.extraProps ?? {}), additionalFields: additionalFieldsProp },
    buildBody: async props => mergeExtra(spec.buildBody ? await spec.buildBody(props) : await productImageFields(props), props.additionalFields),
  })
}

const productActions = [
  productAction({ name: 'product_cutout', displayName: 'Product Cutout', description: 'Create a precise product cutout from a product image.', path: '/product/cutout', extraProps: { sku: Property.ShortText({ displayName: 'SKU', required: false }), forceRmbg: Property.Checkbox({ displayName: 'Force Background Removal', required: false }), preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }), contentModeration: Property.Checkbox({ displayName: 'Content Moderation', required: false }) }, buildBody: async props => ({ ...(await productImageFields(props)), sku: props.sku, force_rmbg: props.forceRmbg, preserve_alpha: props.preserveAlpha, content_moderation: props.contentModeration }) }),
  productAction({ name: 'product_packshot', displayName: 'Product Packshot', description: 'Create a professional packshot with a clean configurable background.', path: '/product/packshot', extraProps: { sku: Property.ShortText({ displayName: 'SKU', required: false }), backgroundColor: Property.ShortText({ displayName: 'Background Color', required: false, defaultValue: '#FFFFFF' }), forceRmbg: Property.Checkbox({ displayName: 'Force Background Removal', required: false }), contentModeration: Property.Checkbox({ displayName: 'Content Moderation', required: false }) }, buildBody: async props => ({ ...(await productImageFields(props)), sku: props.sku, background_color: props.backgroundColor, force_rmbg: props.forceRmbg, content_moderation: props.contentModeration }) }),
  productAction({ name: 'product_shadow', displayName: 'Product Shadow', description: 'Add a consistent shadow to a product cutout.', path: '/product/shadow', extraProps: { sku: Property.ShortText({ displayName: 'SKU', required: false }), shadowType: Property.ShortText({ displayName: 'Shadow Type', required: false }), backgroundColor: Property.ShortText({ displayName: 'Background Color', required: false }), shadowColor: Property.ShortText({ displayName: 'Shadow Color', required: false, defaultValue: '#000000' }), shadowOffset: Property.Json({ displayName: 'Shadow Offset JSON', required: false }), shadowIntensity: Property.Number({ displayName: 'Shadow Intensity', required: false }), shadowBlur: Property.Number({ displayName: 'Shadow Blur', required: false }), shadowWidth: Property.Number({ displayName: 'Shadow Width', required: false }), shadowHeight: Property.Number({ displayName: 'Shadow Height', required: false }), forceRmbg: Property.Checkbox({ displayName: 'Force Background Removal', required: false }), preserveAlpha: Property.Checkbox({ displayName: 'Preserve Alpha', required: false, defaultValue: true }), contentModeration: Property.Checkbox({ displayName: 'Content Moderation', required: false }) }, buildBody: async props => ({ ...(await productImageFields(props)), sku: props.sku, type: props.shadowType, background_color: props.backgroundColor, shadow_color: props.shadowColor, shadow_offset: jsonArray(props.shadowOffset, 'Shadow Offset JSON'), shadow_intensity: props.shadowIntensity, shadow_blur: props.shadowBlur, shadow_width: props.shadowWidth, shadow_height: props.shadowHeight, force_rmbg: props.forceRmbg, preserve_alpha: props.preserveAlpha, content_moderation: props.contentModeration }) }),
  productAction({ name: 'product_lifestyle_shot_by_text', displayName: 'Product Lifestyle Shot By Text', description: 'Generate a lifestyle product shot from a product image and textual scene description.', path: '/product/lifestyle_shot_by_text', extraProps: { sku: Property.ShortText({ displayName: 'SKU', required: false }), sync: syncProp, mode: Property.ShortText({ displayName: 'Mode', required: false }), sceneDescription: Property.LongText({ displayName: 'Scene Description', required: true }), optimizeDescription: Property.Checkbox({ displayName: 'Optimize Description', required: false }), numResults: Property.Number({ displayName: 'Number Of Results', required: false }), placementType: Property.ShortText({ displayName: 'Placement Type', required: false }), aspectRatio: aspectRatioProp, layoutJson: Property.Json({ displayName: 'Placement And Layout JSON', required: false }), excludeElements: Property.LongText({ displayName: 'Exclude Elements', required: false }), originalQuality: Property.Checkbox({ displayName: 'Original Quality', required: false }), forceRmbg: Property.Checkbox({ displayName: 'Force Background Removal', required: false }), contentModeration: Property.Checkbox({ displayName: 'Content Moderation', required: false }) }, buildBody: async props => ({ ...(await productImageFields(props)), ...jsonObject(props.layoutJson, 'Placement And Layout JSON'), sku: props.sku, sync: props.sync, mode: props.mode, scene_description: props.sceneDescription, optimize_description: props.optimizeDescription, num_results: props.numResults, exclude_elements: props.excludeElements, placement_type: props.placementType, original_quality: props.originalQuality, aspect_ratio: props.aspectRatio, force_rmbg: props.forceRmbg, content_moderation: props.contentModeration }) }),
  productAction({ name: 'product_lifestyle_shot_by_image', displayName: 'Product Lifestyle Shot By Image', description: 'Generate a lifestyle product shot from a product image and reference scene images.', path: '/product/lifestyle_shot_by_image', extraProps: { sku: Property.ShortText({ displayName: 'SKU', required: false }), sync: syncProp, referenceImageUrls: Property.LongText({ displayName: 'Reference Image URLs', required: false }), refImageFile: Property.File({ displayName: 'Reference Image File', required: false }), enhanceRefImage: Property.Checkbox({ displayName: 'Enhance Reference Image', required: false }), refImageInfluence: Property.Number({ displayName: 'Reference Image Influence', required: false }), numResults: Property.Number({ displayName: 'Number Of Results', required: false }), placementType: Property.ShortText({ displayName: 'Placement Type', required: false }), aspectRatio: aspectRatioProp, layoutJson: Property.Json({ displayName: 'Placement And Layout JSON', required: false }), originalQuality: Property.Checkbox({ displayName: 'Original Quality', required: false }), forceRmbg: Property.Checkbox({ displayName: 'Force Background Removal', required: false }), contentModeration: Property.Checkbox({ displayName: 'Content Moderation', required: false }) }, buildBody: async props => ({ ...(await productImageFields(props)), ...jsonObject(props.layoutJson, 'Placement And Layout JSON'), sku: props.sku, sync: props.sync, ref_image_urls: [...lines(props.referenceImageUrls), ...((await mediaInput(props, { urlKey: 'unusedReferenceUrl', fileKey: 'refImageFile', fallbackName: 'bria-reference.png' })) ? [await mediaInput(props, { urlKey: 'unusedReferenceUrl', fileKey: 'refImageFile', fallbackName: 'bria-reference.png' })] : [])], enhance_ref_image: props.enhanceRefImage, ref_image_influence: props.refImageInfluence, num_results: props.numResults, placement_type: props.placementType, original_quality: props.originalQuality, aspect_ratio: props.aspectRatio, force_rmbg: props.forceRmbg, content_moderation: props.contentModeration }) }),
  productAction({ name: 'integrate_products_into_scene', displayName: 'Integrate Products Into Scene', description: 'Embed one or more product cutouts into a predefined scene using precise coordinates.', baseUrl: BASE_V2, path: '/image/edit/product/integrate', extraProps: { scene: Property.LongText({ displayName: 'Scene URL or Base64', required: true }), products: Property.Json({ displayName: 'Products JSON', required: true }), seed: seedProp, visualInputContentModeration: Property.Checkbox({ displayName: 'Visual Input Content Moderation', required: false }), visualOutputContentModeration: Property.Checkbox({ displayName: 'Visual Output Content Moderation', required: false }) }, buildBody: props => ({ scene: normalizeMediaString(props.scene), products: jsonArray(props.products, 'Products JSON'), seed: props.seed, visual_input_content_moderation: props.visualInputContentModeration, visual_output_content_moderation: props.visualOutputContentModeration }) }),
  productAction({ name: 'vehicle_shot_by_text', displayName: 'Vehicle Shot By Text', description: 'Create an automotive product shot by placing a vehicle in a text-described environment.', path: '/product/vehicle/shot_by_text', extraProps: { sync: syncProp, mode: Property.ShortText({ displayName: 'Mode', required: false }), sceneDescription: Property.LongText({ displayName: 'Scene Description', required: true }), optimizeDescription: Property.Checkbox({ displayName: 'Optimize Description', required: false }), numResults: Property.Number({ displayName: 'Number Of Results', required: false }), placementType: Property.ShortText({ displayName: 'Placement Type', required: false }), aspectRatio: aspectRatioProp, layoutJson: Property.Json({ displayName: 'Placement And Layout JSON', required: false }), excludeElements: Property.LongText({ displayName: 'Exclude Elements', required: false }), originalQuality: Property.Checkbox({ displayName: 'Original Quality', required: false }), forceRmbg: Property.Checkbox({ displayName: 'Force Background Removal', required: false }), contentModeration: Property.Checkbox({ displayName: 'Content Moderation', required: false }) }, buildBody: async props => ({ ...(await productImageFields(props)), ...jsonObject(props.layoutJson, 'Placement And Layout JSON'), sync: props.sync, mode: props.mode, scene_description: props.sceneDescription, optimize_description: props.optimizeDescription, num_results: props.numResults, exclude_elements: props.excludeElements, placement_type: props.placementType, original_quality: props.originalQuality, aspect_ratio: props.aspectRatio, force_rmbg: props.forceRmbg, content_moderation: props.contentModeration }) }),
  productAction({ name: 'vehicle_segment', displayName: 'Vehicle Segment', description: 'Segment a vehicle image into automotive masks.', path: '/product/vehicle/segment' }),
  productAction({ name: 'vehicle_generate_reflections', displayName: 'Vehicle Generate Reflections', description: 'Generate realistic vehicle reflections using body, window, and wheel masks.', path: '/product/vehicle/generate_reflections', extraProps: { masks: Property.Json({ displayName: 'Masks JSON', required: false }), layers: Property.Checkbox({ displayName: 'Return Layers', required: false }), seed: seedProp }, buildBody: async props => ({ ...(await productImageFields(props)), masks: jsonObject(props.masks, 'Masks JSON'), layers: props.layers, seed: props.seed }) }),
  productAction({ name: 'vehicle_refine_tires', displayName: 'Vehicle Refine Tires', description: 'Refine vehicle tires with surface-aware realistic textures.', path: '/product/vehicle/refine_tires', extraProps: { masks: Property.Json({ displayName: 'Masks JSON', required: false }), layers: Property.Checkbox({ displayName: 'Return Layers', required: false }) }, buildBody: async props => ({ ...(await productImageFields(props)), masks: jsonObject(props.masks, 'Masks JSON'), layers: props.layers }) }),
  productAction({ name: 'vehicle_apply_effect', displayName: 'Vehicle Apply Effect', description: 'Apply automotive visual overlays such as dust, snow, fog, light leaks, or lens flare.', path: '/product/vehicle/apply_effect', extraProps: { effect: Property.ShortText({ displayName: 'Effect', required: true }), layers: Property.Checkbox({ displayName: 'Return Layers', required: false }), seed: seedProp }, buildBody: async props => ({ ...(await productImageFields(props)), effect: props.effect, layers: props.layers, seed: props.seed }) }),
  productAction({ name: 'vehicle_harmonize', displayName: 'Vehicle Harmonize', description: 'Apply a lighting and tone preset to harmonize a vehicle image.', path: '/product/vehicle/harmonize', extraProps: { preset: Property.ShortText({ displayName: 'Preset', required: true }) }, buildBody: async props => ({ ...(await productImageFields(props)), preset: props.preset }) }),
]

const outputCodecProp = Property.StaticDropdown({ displayName: 'Output Container And Codec', required: false, options: { options: ['mp4_h264', 'mp4_h265', 'webm_vp9', 'mov_h265', 'mov_proresks', 'mkv_h264', 'mkv_h265', 'mkv_vp9', 'gif'].map(value => ({ label: value, value })) } })

function videoAction(spec: { name: string; displayName: string; description: string; baseUrl: string; path: string; extraProps?: Record<string, any>; buildBody?: (props: JsonObject) => JsonObject }) {
  return postAction({
    name: spec.name,
    displayName: spec.displayName,
    description: spec.description,
    baseUrl: spec.baseUrl,
    path: spec.path,
    props: { videoUrl: Property.LongText({ displayName: 'Video URL', description: 'Public video URL. BRIA video endpoints require a hosted URL.', required: true }), ...(spec.extraProps ?? {}), outputContainerAndCodec: outputCodecProp, webhookUrl: webhookUrlProp, additionalFields: additionalFieldsProp },
    buildBody: props => mergeExtra({ video: props.videoUrl, output_container_and_codec: props.outputContainerAndCodec, webhook_url: props.webhookUrl, ...(spec.buildBody ? spec.buildBody(props) : {}) }, props.additionalFields),
  })
}

const videoActions = [
  videoAction({ name: 'erase_video_object', displayName: 'Erase Video Object', description: 'Erase masked objects from a short video and reconstruct the background.', baseUrl: BASE_V2_VIDEO_EDIT, path: '/erase', extraProps: { maskUrl: Property.LongText({ displayName: 'Mask Video URL', required: true }), preserveAudio: Property.Checkbox({ displayName: 'Preserve Audio', required: false, defaultValue: true }), autoTrim: Property.Checkbox({ displayName: 'Auto Trim', required: false }) }, buildBody: props => ({ mask: props.maskUrl, preserve_audio: props.preserveAudio, auto_trim: props.autoTrim }) }),
  videoAction({ name: 'generate_video_mask_by_prompt', displayName: 'Generate Video Mask By Prompt', description: 'Generate a video segmentation mask by text prompt.', baseUrl: BASE_V2_VIDEO_SEGMENT, path: '/mask_by_prompt', extraProps: { prompt: Property.LongText({ displayName: 'Prompt', required: true }), autoTrim: Property.Checkbox({ displayName: 'Auto Trim', required: false }) }, buildBody: props => ({ prompt: props.prompt, auto_trim: props.autoTrim }) }),
  videoAction({ name: 'generate_video_mask_by_key_points', displayName: 'Generate Video Mask By Key Points', description: 'Generate a video segmentation mask using positive and negative key points.', baseUrl: BASE_V2_VIDEO_SEGMENT, path: '/mask_by_key_points', extraProps: { frameIndex: Property.Number({ displayName: 'Frame Index', required: false }), keyPoints: Property.Json({ displayName: 'Key Points JSON', required: true }), autoTrim: Property.Checkbox({ displayName: 'Auto Trim', required: false }) }, buildBody: props => ({ frame_index: props.frameIndex, key_points: jsonArray(props.keyPoints, 'Key Points JSON'), auto_trim: props.autoTrim }) }),
  videoAction({ name: 'generate_foreground_video_mask', displayName: 'Generate Foreground Video Mask', description: 'Generate a foreground mask video.', baseUrl: BASE_V2_VIDEO_GENERATE, path: '/foreground_mask' }),
  videoAction({ name: 'increase_video_resolution', displayName: 'Increase Video Resolution', description: 'Upscale a video up to BRIA-supported 8K output.', baseUrl: BASE_V2_VIDEO_EDIT, path: '/increase_resolution', extraProps: { desiredIncrease: Property.Number({ displayName: 'Desired Increase', required: false }), preserveAudio: Property.Checkbox({ displayName: 'Preserve Audio', required: false, defaultValue: true }) }, buildBody: props => ({ desired_increase: props.desiredIncrease, preserve_audio: props.preserveAudio }) }),
  videoAction({ name: 'remove_video_background', displayName: 'Remove Video Background', description: 'Remove a video background and optionally output alpha-capable formats.', baseUrl: BASE_V2_VIDEO_EDIT, path: '/remove_background', extraProps: { backgroundColor: Property.ShortText({ displayName: 'Background Color', required: false }), preserveAudio: Property.Checkbox({ displayName: 'Preserve Audio', required: false, defaultValue: true }) }, buildBody: props => ({ background_color: props.backgroundColor, preserve_audio: props.preserveAudio }) }),
  videoAction({ name: 'replace_video_background', displayName: 'Replace Video Background', description: 'Composite a hosted image or video background behind the foreground subject.', baseUrl: BASE_V2_VIDEO_EDIT, path: '/replace_background', extraProps: { backgroundUrl: Property.LongText({ displayName: 'Background URL', required: true }), preserveAudio: Property.Checkbox({ displayName: 'Preserve Audio', required: false, defaultValue: true }) }, buildBody: props => ({ background_url: props.backgroundUrl, preserve_audio: props.preserveAudio }) }),
  videoAction({ name: 'create_green_screen_video', displayName: 'Create Green Screen Video', description: 'Replace the video background with a green or blue chroma-key screen.', baseUrl: BASE_V2_VIDEO_EDIT, path: '/green_screen', extraProps: { greenShade: Property.ShortText({ displayName: 'Green Shade', required: false }), preserveAudio: Property.Checkbox({ displayName: 'Preserve Audio', required: false, defaultValue: true }) }, buildBody: props => ({ green_shade: props.greenShade, preserve_audio: props.preserveAudio }) }),
]

const generateTailoredImage = postAction({
  name: 'generate_tailored_image',
  displayName: 'Generate Tailored Image',
  description: 'Generate an image using a BRIA tailored model ID loaded from the live tailored model list.',
  baseUrl: BASE_V2,
  path: '/image/generate/tailored',
  props: { tailoredModelId: Property.ShortText({ displayName: 'Tailored Model ID', description: 'Use List Tailored Models to load current model IDs dynamically.', required: true }), tailoredModelInfluence: Property.Number({ displayName: 'Tailored Model Influence', required: false, defaultValue: 1 }), prompt: promptProp, structuredPrompt: Property.Json({ displayName: 'Structured Prompt JSON or String', required: false }), negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }), guidanceScale: Property.Number({ displayName: 'Guidance Scale', required: false }), aspectRatio: aspectRatioProp, stepsNum: Property.Number({ displayName: 'Steps Number', required: false }), seed: seedProp, sync: syncProp, promptContentModeration: Property.Checkbox({ displayName: 'Prompt Content Moderation', required: false }), visualOutputContentModeration: Property.Checkbox({ displayName: 'Visual Output Content Moderation', required: false }), additionalFields: additionalFieldsProp },
  buildBody: props => mergeExtra({ tailored_model_id: props.tailoredModelId, tailored_model_influence: props.tailoredModelInfluence, prompt: props.prompt, structured_prompt: jsonString(props.structuredPrompt, 'Structured Prompt'), negative_prompt: props.negativePrompt, guidance_scale: props.guidanceScale, aspect_ratio: props.aspectRatio, steps_num: props.stepsNum, seed: props.seed, sync: props.sync, prompt_content_moderation: props.promptContentModeration, visual_output_content_moderation: props.visualOutputContentModeration }, props.additionalFields),
})

const generateTailoredStructuredPrompt = postAction({
  name: 'generate_tailored_structured_prompt',
  displayName: 'Generate Tailored Structured Prompt',
  description: 'Generate a structured prompt using a tailored model visual schema.',
  baseUrl: BASE_V2,
  path: '/structured_prompt/generate/tailored',
  props: { tailoredModelId: Property.ShortText({ displayName: 'Tailored Model ID', required: true }), prompt: promptProp, structuredPrompt: Property.Json({ displayName: 'Structured Prompt JSON or String', required: false }), seed: seedProp, sync: syncProp, promptContentModeration: Property.Checkbox({ displayName: 'Prompt Content Moderation', required: false }), additionalFields: additionalFieldsProp },
  buildBody: props => mergeExtra({ tailored_model_id: props.tailoredModelId, prompt: props.prompt, structured_prompt: jsonString(props.structuredPrompt, 'Structured Prompt'), seed: props.seed, sync: props.sync, prompt_content_moderation: props.promptContentModeration }, props.additionalFields),
})

const generateTailoredVideoFromImage = postAction({
  name: 'generate_tailored_video_from_image',
  displayName: 'Generate Tailored Video From Image',
  description: 'Animate a source image created by a tailored model into a short video.',
  baseUrl: BASE_V2,
  path: '/video/generate/tailored/image-to-video',
  props: { tailoredModelId: Property.ShortText({ displayName: 'Tailored Model ID', required: true }), imageUrl: imageUrlProp, imageFile: imageFileProp, seed: seedProp, additionalFields: additionalFieldsProp },
  buildBody: async props => {
    const image = await mediaInput(props)
    if (!image) throw new Error('Provide Image URL/Base64 or Image File.')
    return mergeExtra({ tailored_model_id: props.tailoredModelId, image, seed: props.seed }, props.additionalFields)
  },
})

function pathFromTemplate(template: string, props: JsonObject): string {
  return template
    .replace('{project_id}', encodeURIComponent(String(props.projectId ?? '')))
    .replace('{dataset_id}', encodeURIComponent(String(props.datasetId ?? '')))
    .replace('{image_id}', encodeURIComponent(String(props.imageId ?? '')))
    .replace('{model_id}', encodeURIComponent(String(props.modelId ?? '')))
    .replace('{checkpoint_step}', encodeURIComponent(String(props.checkpointStep ?? '')))
}

function idProp(name: string) {
  return Property.ShortText({ displayName: name, required: true })
}

function tailoredAction(spec: { name: string; displayName: string; description: string; method: BriaMethod; path: string; props?: Record<string, any>; query?: (props: JsonObject) => JsonObject; body?: (props: JsonObject) => Promise<JsonObject> | JsonObject; confirmDelete?: boolean }) {
  return createAction({
    name: spec.name,
    displayName: spec.displayName,
    description: spec.description,
    requireAuth: true,
    props: { ...(spec.props ?? {}), ...(spec.confirmDelete ? { confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }) } : {}), additionalFields: additionalFieldsProp },
    async run(context) {
      const props = context.propsValue as JsonObject
      if (spec.confirmDelete && props.confirmDelete !== true) throw new Error('Confirm Delete must be checked for this destructive action.')
      const body = spec.body ? await spec.body(props) : undefined
      return briaRequest(context.auth, BASE_V1, pathFromTemplate(spec.path, props), { method: spec.method, query: spec.query?.(props), body: body ? mergeExtra(body, props.additionalFields) : spec.method === 'GET' ? undefined : jsonObject(props.additionalFields, 'Additional Fields') })
    },
  })
}

const tailoredActions = [
  generateTailoredImage,
  generateTailoredStructuredPrompt,
  generateTailoredVideoFromImage,
  tailoredAction({ name: 'create_tailored_project', displayName: 'Create Tailored Project', description: 'Create a BRIA tailored generation project.', method: 'POST', path: '/tailored-gen/projects', props: { projectName: Property.ShortText({ displayName: 'Project Name', required: true }), projectDescription: Property.LongText({ displayName: 'Project Description', required: false }), ipName: Property.ShortText({ displayName: 'IP Name', required: true }), ipDescription: Property.LongText({ displayName: 'IP Description', required: false }), ipMedium: Property.ShortText({ displayName: 'IP Medium', required: true }), ipType: Property.ShortText({ displayName: 'IP Type', required: true }) }, body: props => ({ project_name: props.projectName, project_description: props.projectDescription, ip_name: props.ipName, ip_description: props.ipDescription, ip_medium: props.ipMedium, ip_type: props.ipType }) }),
  tailoredAction({ name: 'list_tailored_projects', displayName: 'List Tailored Projects', description: 'List BRIA tailored generation projects.', method: 'GET', path: '/tailored-gen/projects' }),
  tailoredAction({ name: 'get_tailored_project', displayName: 'Get Tailored Project', description: 'Get a BRIA tailored generation project.', method: 'GET', path: '/tailored-gen/projects/{project_id}', props: { projectId: idProp('Project ID') } }),
  tailoredAction({ name: 'update_tailored_project', displayName: 'Update Tailored Project', description: 'Update a tailored generation project.', method: 'PUT', path: '/tailored-gen/projects/{project_id}', props: { projectId: idProp('Project ID'), projectName: Property.ShortText({ displayName: 'Project Name', required: false }), projectDescription: Property.LongText({ displayName: 'Project Description', required: false }), ipName: Property.ShortText({ displayName: 'IP Name', required: false }), ipDescription: Property.LongText({ displayName: 'IP Description', required: false }) }, body: props => ({ project_name: props.projectName, project_description: props.projectDescription, ip_name: props.ipName, ip_description: props.ipDescription }) }),
  tailoredAction({ name: 'delete_tailored_project', displayName: 'Delete Tailored Project', description: 'Permanently delete a tailored project and associated resources.', method: 'DELETE', path: '/tailored-gen/projects/{project_id}', props: { projectId: idProp('Project ID') }, confirmDelete: true }),
  tailoredAction({ name: 'create_tailored_dataset', displayName: 'Create Tailored Dataset', description: 'Create a dataset for tailored model training.', method: 'POST', path: '/tailored-gen/datasets', props: { projectId: idProp('Project ID'), name: Property.ShortText({ displayName: 'Dataset Name', required: true }), uploadType: Property.ShortText({ displayName: 'Upload Type', required: false }) }, body: props => ({ project_id: Number(props.projectId), name: props.name, upload_type: props.uploadType }) }),
  tailoredAction({ name: 'list_tailored_datasets', displayName: 'List Tailored Datasets', description: 'List all tailored datasets.', method: 'GET', path: '/tailored-gen/datasets' }),
  tailoredAction({ name: 'list_tailored_project_datasets', displayName: 'List Tailored Project Datasets', description: 'List datasets for a tailored project.', method: 'GET', path: '/tailored-gen/projects/{project_id}/datasets', props: { projectId: idProp('Project ID'), status: Property.ShortText({ displayName: 'Status Filter', required: false }) }, query: props => ({ status: props.status }) }),
  tailoredAction({ name: 'get_tailored_dataset', displayName: 'Get Tailored Dataset', description: 'Get a tailored dataset and its images.', method: 'GET', path: '/tailored-gen/datasets/{dataset_id}', props: { datasetId: idProp('Dataset ID') } }),
  tailoredAction({ name: 'update_tailored_dataset', displayName: 'Update Tailored Dataset', description: 'Update a tailored dataset name, visual schema, or status.', method: 'PUT', path: '/tailored-gen/datasets/{dataset_id}', props: { datasetId: idProp('Dataset ID'), name: Property.ShortText({ displayName: 'Dataset Name', required: false }), visualSchema: Property.Json({ displayName: 'Visual Schema JSON or String', required: false }), status: Property.ShortText({ displayName: 'Status', required: false }) }, body: props => ({ name: props.name, visual_schema: jsonString(props.visualSchema, 'Visual Schema'), status: props.status }) }),
  tailoredAction({ name: 'delete_tailored_dataset', displayName: 'Delete Tailored Dataset', description: 'Delete a tailored dataset and associated images.', method: 'DELETE', path: '/tailored-gen/datasets/{dataset_id}', props: { datasetId: idProp('Dataset ID') }, confirmDelete: true }),
  tailoredAction({ name: 'clone_tailored_dataset', displayName: 'Clone Tailored Dataset', description: 'Clone a tailored dataset as a draft.', method: 'POST', path: '/tailored-gen/datasets/{dataset_id}/clone', props: { datasetId: idProp('Dataset ID'), name: Property.ShortText({ displayName: 'Clone Name', required: false }), description: Property.LongText({ displayName: 'Description', required: false }) }, body: props => ({ name: props.name, description: props.description }) }),
  tailoredAction({ name: 'upload_tailored_dataset_image', displayName: 'Upload Tailored Dataset Image', description: 'Upload one image to a basic tailored dataset using a URL or file base64.', method: 'POST', path: '/tailored-gen/datasets/{dataset_id}/images', props: { datasetId: idProp('Dataset ID'), imageUrl: imageUrlProp, imageFile: imageFileProp, imageName: Property.ShortText({ displayName: 'Image Name', required: false }), increaseResolution: Property.Checkbox({ displayName: 'Increase Resolution', required: false }), contentModeration: Property.Checkbox({ displayName: 'Content Moderation', required: false }) }, body: async props => ({ image_url: normalizeMediaString(props.imageUrl), file: await base64FromFile(props.imageFile, 'bria-dataset-image.png'), image_name: props.imageName, increase_resolution: props.increaseResolution, content_moderation: props.contentModeration }) }),
  tailoredAction({ name: 'list_tailored_dataset_images', displayName: 'List Tailored Dataset Images', description: 'List images in a tailored dataset.', method: 'GET', path: '/tailored-gen/datasets/{dataset_id}/images', props: { datasetId: idProp('Dataset ID') } }),
  tailoredAction({ name: 'regenerate_tailored_captions', displayName: 'Regenerate Tailored Captions', description: 'Regenerate captions for all images in a tailored dataset.', method: 'PUT', path: '/tailored-gen/datasets/{dataset_id}/images', props: { datasetId: idProp('Dataset ID') } }),
  tailoredAction({ name: 'bulk_upload_tailored_images', displayName: 'Bulk Upload Tailored Images', description: 'Bulk upload a ZIP of images to an advanced tailored dataset.', method: 'POST', path: '/tailored-gen/datasets/{dataset_id}/images/bulk-upload', props: { datasetId: idProp('Dataset ID'), zipUrl: Property.LongText({ displayName: 'ZIP URL', required: true }), contentModeration: Property.Checkbox({ displayName: 'Content Moderation', required: false }) }, body: props => ({ zip_url: props.zipUrl, content_moderation: props.contentModeration }) }),
  tailoredAction({ name: 'get_tailored_bulk_upload_status', displayName: 'Get Tailored Bulk Upload Status', description: 'Retrieve the status of a tailored dataset bulk upload.', method: 'GET', path: '/tailored-gen/datasets/{dataset_id}/images/bulk-upload/status', props: { datasetId: idProp('Dataset ID') } }),
  tailoredAction({ name: 'get_tailored_dataset_image', displayName: 'Get Tailored Dataset Image', description: 'Get a single image in a tailored dataset.', method: 'GET', path: '/tailored-gen/datasets/{dataset_id}/images/{image_id}', props: { datasetId: idProp('Dataset ID'), imageId: idProp('Image ID') } }),
  tailoredAction({ name: 'update_tailored_image_caption', displayName: 'Update Tailored Image Caption', description: 'Update or regenerate a caption for one tailored dataset image.', method: 'PUT', path: '/tailored-gen/datasets/{dataset_id}/images/{image_id}', props: { datasetId: idProp('Dataset ID'), imageId: idProp('Image ID'), caption: Property.Json({ displayName: 'Caption JSON or String', required: false }), regenerateCaption: Property.Checkbox({ displayName: 'Regenerate Caption', required: false }) }, body: props => ({ caption: jsonString(props.caption, 'Caption'), regenerate_caption: props.regenerateCaption }) }),
  tailoredAction({ name: 'delete_tailored_dataset_image', displayName: 'Delete Tailored Dataset Image', description: 'Delete an image from a tailored dataset.', method: 'DELETE', path: '/tailored-gen/datasets/{dataset_id}/images/{image_id}', props: { datasetId: idProp('Dataset ID'), imageId: idProp('Image ID') }, confirmDelete: true }),
  tailoredAction({ name: 'generate_visual_schema', displayName: 'Generate Visual Schema', description: 'Generate a tailored visual schema from five to ten sample images.', method: 'POST', path: '/tailored-gen/generate_visual_schema', props: { imageUrls: Property.LongText({ displayName: 'Image URLs or Base64 Values', required: true }), contentModeration: Property.Checkbox({ displayName: 'Content Moderation', required: false }) }, body: props => ({ images: lines(props.imageUrls), content_moderation: props.contentModeration }) }),
  tailoredAction({ name: 'refine_structured_prompt', displayName: 'Refine Structured Prompt', description: 'Refine a visual schema or image caption using natural-language instructions.', method: 'POST', path: '/tailored-gen/refine_structured_prompt', props: { datasetId: idProp('Dataset ID'), structuredPrompt: Property.Json({ displayName: 'Structured Prompt JSON or String', required: true }), instruction: Property.LongText({ displayName: 'Instruction', required: true }), contextImages: Property.Json({ displayName: 'Context Images JSON', required: false }) }, body: props => ({ dataset_id: Number(props.datasetId), structured_prompt: jsonString(props.structuredPrompt, 'Structured Prompt'), instruction: props.instruction, context_images: jsonArray(props.contextImages, 'Context Images JSON') }) }),
  tailoredAction({ name: 'create_tailored_model', displayName: 'Create Tailored Model', description: 'Create a tailored generation model from a dataset.', method: 'POST', path: '/tailored-gen/models', props: { name: Property.ShortText({ displayName: 'Model Name', required: true }), datasetId: idProp('Dataset ID'), trainingMode: Property.ShortText({ displayName: 'Training Mode', required: false }), description: Property.LongText({ displayName: 'Description', required: false }) }, body: props => ({ name: props.name, dataset_id: Number(props.datasetId), training_mode: props.trainingMode, description: props.description }) }),
  tailoredAction({ name: 'list_tailored_models', displayName: 'List Tailored Models', description: 'Load current tailored model names and IDs dynamically from BRIA.', method: 'GET', path: '/tailored-gen/models', props: { status: Property.ShortText({ displayName: 'Status Filter', required: false }) }, query: props => ({ status: props.status }) }),
  tailoredAction({ name: 'list_tailored_project_models', displayName: 'List Tailored Project Models', description: 'List current tailored model IDs for a project.', method: 'GET', path: '/tailored-gen/projects/{project_id}/models', props: { projectId: idProp('Project ID'), status: Property.ShortText({ displayName: 'Status Filter', required: false }) }, query: props => ({ status: props.status }) }),
  tailoredAction({ name: 'get_tailored_model', displayName: 'Get Tailored Model', description: 'Get tailored model details.', method: 'GET', path: '/tailored-gen/models/{model_id}', props: { modelId: idProp('Model ID') } }),
  tailoredAction({ name: 'update_tailored_model', displayName: 'Update Tailored Model', description: 'Update tailored model metadata.', method: 'PUT', path: '/tailored-gen/models/{model_id}', props: { modelId: idProp('Model ID'), name: Property.ShortText({ displayName: 'Model Name', required: false }), description: Property.LongText({ displayName: 'Description', required: false }) }, body: props => ({ name: props.name, description: props.description }) }),
  tailoredAction({ name: 'delete_tailored_model', displayName: 'Delete Tailored Model', description: 'Delete a tailored model.', method: 'DELETE', path: '/tailored-gen/models/{model_id}', props: { modelId: idProp('Model ID') }, confirmDelete: true }),
  tailoredAction({ name: 'start_tailored_model_training', displayName: 'Start Tailored Model Training', description: 'Start training for a tailored model.', method: 'POST', path: '/tailored-gen/models/{model_id}/start_training', props: { modelId: idProp('Model ID'), learningRate: Property.Number({ displayName: 'Learning Rate', required: false }), lrScheduler: Property.ShortText({ displayName: 'LR Scheduler', required: false }), totalTrainingSteps: Property.Number({ displayName: 'Total Training Steps', required: false }), rank: Property.Number({ displayName: 'Rank', required: false }), checkpointInterval: Property.Number({ displayName: 'Checkpoint Interval', required: false }), lrWarmupSteps: Property.Number({ displayName: 'LR Warmup Steps', required: false }) }, body: props => ({ learning_rate: props.learningRate, lr_scheduler: props.lrScheduler, total_training_steps: props.totalTrainingSteps, rank: props.rank, checkpoint_interval: props.checkpointInterval, lr_warmup_steps: props.lrWarmupSteps }) }),
  tailoredAction({ name: 'stop_tailored_model_training', displayName: 'Stop Tailored Model Training', description: 'Stop an active tailored model training run.', method: 'POST', path: '/tailored-gen/models/{model_id}/stop_training', props: { modelId: idProp('Model ID'), confirmStop: Property.Checkbox({ displayName: 'Confirm Stop', required: true, defaultValue: false }) }, body: props => { if (props.confirmStop !== true) throw new Error('Confirm Stop must be checked.'); return {} } }),
  tailoredAction({ name: 'list_tailored_model_checkpoints', displayName: 'List Tailored Model Checkpoints', description: 'List checkpoints for an expert tailored model.', method: 'GET', path: '/tailored-gen/models/{model_id}/checkpoints', props: { modelId: idProp('Model ID') } }),
  tailoredAction({ name: 'get_tailored_model_checkpoint', displayName: 'Get Tailored Model Checkpoint', description: 'Get a specific tailored model checkpoint.', method: 'GET', path: '/tailored-gen/models/{model_id}/checkpoints/{checkpoint_step}', props: { modelId: idProp('Model ID'), checkpointStep: idProp('Checkpoint Step') } }),
  tailoredAction({ name: 'delete_tailored_model_checkpoint', displayName: 'Delete Tailored Model Checkpoint', description: 'Delete a tailored model checkpoint.', method: 'DELETE', path: '/tailored-gen/models/{model_id}/checkpoints/{checkpoint_step}', props: { modelId: idProp('Model ID'), checkpointStep: idProp('Checkpoint Step') }, confirmDelete: true }),
  tailoredAction({ name: 'download_tailored_model', displayName: 'Download Tailored Model', description: 'Get a presigned download URL and model metadata for a trained tailored model.', method: 'GET', path: '/tailored-gen/models/{model_id}/download', props: { modelId: idProp('Model ID') } }),
  tailoredAction({ name: 'download_tailored_dataset', displayName: 'Download Tailored Dataset', description: 'Get a presigned download URL for a tailored dataset.', method: 'GET', path: '/datasets/{dataset_id}/download', props: { datasetId: idProp('Dataset ID') } }),
]

const getRequestStatus = createAction({
  name: 'get_request_status',
  displayName: 'Get Request Status',
  description: 'Retrieve the current status for an asynchronous BRIA V2 request by request_id or status_url.',
  requireAuth: true,
  props: { requestId: Property.ShortText({ displayName: 'Request ID', required: false }), statusUrl: Property.LongText({ displayName: 'Status URL', required: false }) },
  async run(context) {
    return getStatus(context.auth, context.propsValue as JsonObject)
  },
})

const downloadAsset = createAction({
  name: 'download_asset',
  displayName: 'Download Asset',
  description: 'Download a BRIA result asset URL and return base64 content.',
  requireAuth: false,
  props: { assetUrl: Property.LongText({ displayName: 'Asset URL', required: true }) },
  async run(context) {
    const { assetUrl } = context.propsValue as { assetUrl: string }
    const response = await fetchSafePublicUrl(assetUrl, { label: 'Asset URL' })
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (!response.ok) {
      const text = new TextDecoder().decode(bytes)
      throw new Error(`Asset download failed (${response.status}): ${text || response.statusText}`)
    }
    return { base64: bytesToBase64(bytes), contentType: response.headers.get('content-type') || 'application/octet-stream', bytes: bytes.byteLength }
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a bounded BRIA API call to documented image, video, product, status, or tailored generation paths.',
  requireAuth: true,
  props: {
    baseUrl: Property.StaticDropdown({ displayName: 'API Base', required: true, defaultValue: BASE_V2, options: { options: [{ label: 'V2 Core', value: BASE_V2 }, { label: 'V2 Image Edit', value: BASE_V2_IMAGE_EDIT }, { label: 'V2 Video Edit', value: BASE_V2_VIDEO_EDIT }, { label: 'V2 Video Segment', value: BASE_V2_VIDEO_SEGMENT }, { label: 'V2 Video Generate', value: BASE_V2_VIDEO_GENERATE }, { label: 'V1 Product/Tailored', value: BASE_V1 }] } }),
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: ['GET', 'POST', 'PUT', 'DELETE'].map(value => ({ label: value, value })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under the selected BRIA API base.', required: true }),
    query: Property.Json({ displayName: 'Query Parameters JSON', required: false }),
    body: Property.Json({ displayName: 'Body JSON', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const baseUrl = String(props.baseUrl || BASE_V2)
    const path = normalizePath(String(props.path || ''))
    const allowedPrefixes = CUSTOM_API_PREFIXES[baseUrl] ?? []
    if (!allowedPrefixes.some(prefix => path === prefix || path.startsWith(prefix))) throw new Error(`BRIA custom API path for ${baseUrl} must start with one of: ${allowedPrefixes.join(', ')}.`)
    const method = String(props.method || 'GET').toUpperCase() as BriaMethod
    if (method !== 'GET' && props.confirmMutation !== true) throw new Error('Confirm Mutation must be checked for POST, PUT, or DELETE custom API calls.')
    return briaRequest(context.auth, baseUrl, path, { method, query: jsonObject(props.query, 'Query Parameters JSON'), body: method === 'GET' ? undefined : jsonObject(props.body, 'Body JSON') })
  },
})

function requestStatusTrigger(name: string, displayName: string, targetStatuses?: string[]) {
  return createTrigger({
    name,
    displayName,
    description: targetStatuses?.length ? `Triggers when a BRIA request reaches ${targetStatuses.join(' or ')}.` : 'Triggers when a BRIA async request status changes.',
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: { requestId: Property.ShortText({ displayName: 'Request ID', required: false }), statusUrl: Property.LongText({ displayName: 'Status URL', required: false }) },
    sampleData: { request_id: 'req_123', status: targetStatuses?.[0] || 'COMPLETED', result: { image_url: 'https://example.com/result.png' } },
    async onEnable(context) {
      const props = context.propsValue as JsonObject
      const status = await getStatus(context.auth, props)
      await context.store.put(`bria-ai:${name}:${props.requestId || props.statusUrl}`, String(status.status ?? ''))
    },
    async onDisable(context) {
      const props = context.propsValue as JsonObject
      await context.store.delete(`bria-ai:${name}:${props.requestId || props.statusUrl}`)
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const current = await getStatus(context.auth, props)
      const status = String(current.status ?? '')
      const key = `bria-ai:${name}:${props.requestId || props.statusUrl}`
      const previous = await context.store.get(key) as string | null
      await context.store.put(key, status)
      const matched = targetStatuses?.length ? targetStatuses.map(item => item.toUpperCase()).includes(status.toUpperCase()) && previous?.toUpperCase() !== status.toUpperCase() : previous && previous !== status
      return matched ? [current] : []
    },
  })
}

function webhookTrigger(name: string, displayName: string, targetStatuses?: string[]) {
  return createTrigger({
    name,
    displayName,
    description: targetStatuses?.length ? `Receives parsed BRIA webhooks whose status is ${targetStatuses.join(' or ')}. Signature verification requires raw body and BRIA signature headers.` : 'Receives parsed BRIA webhook payloads. Signature verification requires raw body and BRIA signature headers.',
    type: TriggerStrategy.WEBHOOK,
    requireAuth: false,
    props: {},
    sampleData: { request_id: 'req_123', status: targetStatuses?.[0] || 'COMPLETED', result: { image_url: 'https://example.com/result.png' } },
    async onEnable() {},
    async onDisable() {},
    async run(context) {
      const payload = webhookPayload(context)
      const status = statusFromPayload(payload)
      if (!targetStatuses?.length) return [payload]
      return targetStatuses.map(item => item.toUpperCase()).includes(status.toUpperCase()) ? [payload] : []
    },
  })
}

const requestStatusChanged = requestStatusTrigger('request_status_changed', 'Request Status Changed')
const requestCompleted = requestStatusTrigger('request_completed', 'Request Completed', ['COMPLETED'])
const requestFailed = requestStatusTrigger('request_failed', 'Request Failed', ['ERROR', 'UNKNOWN', 'FAILED'])
const webhookReceived = webhookTrigger('webhook_received', 'Webhook Received')
const webhookCompleted = webhookTrigger('webhook_completed', 'Webhook Completed', ['COMPLETED'])
const webhookFailed = webhookTrigger('webhook_failed', 'Webhook Failed', ['ERROR', 'UNKNOWN', 'FAILED'])

export const briaAi = createPiece({
  displayName: 'BRIA AI',
  description: 'Generate and edit commercial-safe images, product shots, videos, and tailored visual models with BRIA APIs.',
  logoUrl: 'https://weavz.io/integrations/bria-ai.svg',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({ displayName: 'API Token', description: 'BRIA API token. Requests are authenticated with the api_token header.', required: true }),
  actions: [
    generateImage,
    generateImageLite,
    generateStructuredPrompt,
    generateStructuredPromptFromDiff,
    generateStructuredPromptLite,
    editImage,
    generateStructuredInstruction,
    ...imageEditOperations,
    ...productActions,
    ...videoActions,
    ...tailoredActions,
    getRequestStatus,
    downloadAsset,
    customApiCall,
  ],
  triggers: [requestStatusChanged, requestCompleted, requestFailed, webhookReceived, webhookCompleted, webhookFailed],
})
