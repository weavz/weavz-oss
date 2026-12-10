import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>
type IdeogramMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const API_BASE_URL = 'https://api.ideogram.ai'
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
  if (!trimmed) throw new Error('Ideogram API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Ideogram API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  return withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
}

function requestUrl(path: string, query?: JsonRecord): URL {
  const url = new URL(`${API_BASE_URL}${normalizePath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item))
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url
}

async function ideogramRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: IdeogramMethod; query?: JsonRecord; body?: JsonRecord | FormData } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const body = options.body
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method,
    redirect: 'manual',
    headers: {
      'Api-Key': secretTextValue(auth, 'Ideogram API key'),
      Accept: 'application/json',
      ...(body && !isForm && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body && method !== 'GET' ? (isForm ? body : JSON.stringify(body)) : undefined,
  })
  if (response.status >= 300 && response.status < 400) throw new Error(`Ideogram request redirected (${response.status}).`)
  const contentType = response.headers.get('content-type') || 'application/octet-stream'
  if (contentType.includes('application/json')) {
    const text = await response.text()
    const parsed = parseJson(text)
    if (!response.ok) {
      throw new Error(`Ideogram API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
    }
    return (parsed === undefined ? { success: true, status: response.status } : parsed) as T
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!response.ok) {
    const text = new TextDecoder().decode(bytes)
    throw new Error(`Ideogram API error (${response.status}): ${text || response.statusText}`)
  }
  return {
    contentType,
    sizeBytes: bytes.byteLength,
    base64: bytesToBase64(bytes),
  } as T
}

async function appendFile(form: FormData, field: string, file: unknown, defaultFilename: string): Promise<void> {
  if (file === undefined || file === null || file === '') return
  const resolved = await resolveFileInput(file, { defaultFilename })
  form.append(field, new Blob([resolved.bytes], { type: resolved.mimeType }), resolved.filename || defaultFilename)
}

function appendField(form: FormData, field: string, value: unknown): void {
  if (value === undefined || value === null || value === '') return
  if (Array.isArray(value)) {
    for (const item of value) appendField(form, field, item)
    return
  }
  if (isRecord(value)) {
    form.append(field, JSON.stringify(value))
    return
  }
  form.append(field, String(value))
}

function appendFields(form: FormData, fields: JsonRecord): void {
  for (const [field, value] of Object.entries(cleanObject(fields))) appendField(form, field, value)
}

async function multipart(fields: JsonRecord, files: Array<{ field: string; file: unknown; filename: string }> = []): Promise<FormData> {
  const form = new FormData()
  appendFields(form, fields)
  for (const item of files) await appendFile(form, item.field, item.file, item.filename)
  return form
}

function requireTextOrJsonPrompt(props: JsonRecord): void {
  const hasText = typeof props.textPrompt === 'string' && props.textPrompt.trim().length > 0
  const hasJson = props.jsonPrompt !== undefined && props.jsonPrompt !== null && props.jsonPrompt !== ''
  if (!hasText && !hasJson) throw new Error('Provide either Text Prompt or JSON Prompt.')
  if (hasText && hasJson) throw new Error('Text Prompt and JSON Prompt are mutually exclusive.')
}

function requireMutationConfirmation(method: string, confirmMutation?: boolean): void {
  if (MUTATION_METHODS.has(method) && confirmMutation !== true) {
    throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
  }
}

const v4ResolutionProp = Property.StaticDropdown({
  displayName: 'Resolution',
  required: false,
  options: {
    options: [
      '2048x2048',
      '1440x2880',
      '2880x1440',
      '1664x2496',
      '2496x1664',
      '1792x2240',
      '2240x1792',
      '1440x2560',
      '2560x1440',
      '1600x2560',
      '2560x1600',
      '1728x2304',
      '2304x1728',
      '1296x3168',
      '3168x1296',
      '1152x2944',
      '2944x1152',
      '1248x3328',
      '3328x1248',
      '1280x3072',
      '3072x1280',
      '1024x3072',
      '3072x1024',
    ].map(value => ({ label: value, value })),
  },
})

const renderingSpeedProp = Property.StaticDropdown({
  displayName: 'Rendering Speed',
  required: false,
  defaultValue: 'DEFAULT',
  options: {
    options: [
      { label: 'Turbo', value: 'TURBO' },
      { label: 'Default', value: 'DEFAULT' },
      { label: 'Quality', value: 'QUALITY' },
    ],
  },
})

const renderingSpeedWithFlashProp = Property.StaticDropdown({
  displayName: 'Rendering Speed',
  required: false,
  defaultValue: 'DEFAULT',
  options: {
    options: [
      { label: 'Flash', value: 'FLASH' },
      { label: 'Turbo', value: 'TURBO' },
      { label: 'Default', value: 'DEFAULT' },
      { label: 'Quality', value: 'QUALITY' },
    ],
  },
})

const v3AspectRatioProp = Property.StaticDropdown({
  displayName: 'Aspect Ratio',
  required: false,
  options: {
    options: ['1x3', '3x1', '1x2', '2x1', '9x16', '16x9', '10x16', '16x10', '2x3', '3x2', '3x4', '4x3', '4x5', '5x4', '1x1'].map(value => ({ label: value, value })),
  },
})

const magicPromptProp = Property.StaticDropdown({
  displayName: 'Magic Prompt',
  required: false,
  defaultValue: 'AUTO',
  options: {
    options: [
      { label: 'Auto', value: 'AUTO' },
      { label: 'On', value: 'ON' },
      { label: 'Off', value: 'OFF' },
    ],
  },
})

const v3StyleTypeProp = Property.StaticDropdown({
  displayName: 'Style Type',
  required: false,
  options: {
    options: ['AUTO', 'GENERAL', 'REALISTIC', 'DESIGN', 'FICTION'].map(value => ({ label: value, value })),
  },
})

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional official Ideogram request fields to merge into the request.',
  required: false,
})

const textPromptProp = Property.LongText({ displayName: 'Text Prompt', required: false })
const jsonPromptProp = Property.Json({ displayName: 'JSON Prompt', description: 'Structured Ideogram V4 JSON prompt. Mutually exclusive with Text Prompt.', required: false })
const promptProp = Property.LongText({ displayName: 'Prompt', required: true })
const imageProp = Property.File({ displayName: 'Image', description: 'Image URL, data URL, base64 payload, Blob, or inline file object.', required: true })

function v4GenerationFields(props: JsonRecord): JsonRecord {
  requireTextOrJsonPrompt(props)
  return {
    text_prompt: props.textPrompt,
    json_prompt: props.jsonPrompt ? jsonObject(props.jsonPrompt, 'JSON Prompt') : undefined,
    resolution: props.resolution,
    rendering_speed: props.renderingSpeed,
    enable_copyright_detection: props.enableCopyrightDetection,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  }
}

function v3ImageFields(props: JsonRecord): JsonRecord {
  return {
    prompt: props.prompt,
    seed: props.seed,
    resolution: props.resolution,
    aspect_ratio: props.aspectRatio,
    rendering_speed: props.renderingSpeed,
    magic_prompt: props.magicPrompt,
    negative_prompt: props.negativePrompt,
    num_images: props.numImages,
    color_palette: props.colorPalette ? jsonObject(props.colorPalette, 'Color Palette') : undefined,
    style_codes: props.styleCodes,
    style_type: props.styleType,
    style_preset: props.stylePreset,
    custom_model_uri: props.customModelUri,
    enable_copyright_detection: props.enableCopyrightDetection,
    ...jsonObject(props.additionalFields, 'Additional Fields'),
  }
}

const generateV4 = createAction({
  name: 'generate_v4',
  displayName: 'Generate V4',
  description: 'Generate images synchronously with Ideogram 4.0.',
  requireAuth: true,
  props: {
    textPrompt: textPromptProp,
    jsonPrompt: jsonPromptProp,
    resolution: v4ResolutionProp,
    renderingSpeed: renderingSpeedProp,
    enableCopyrightDetection: Property.Checkbox({ displayName: 'Enable Copyright Detection', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/v1/ideogram-v4/generate', {
      method: 'POST',
      body: await multipart(v4GenerationFields(props)),
    })
  },
})

const startGenerateV4Async = createAction({
  name: 'start_generate_v4_async',
  displayName: 'Start Generate V4 Async',
  description: 'Start asynchronous Ideogram 4.0 generation and return a generation ID. Use polling or your own verified webhook receiver for callbacks.',
  requireAuth: true,
  props: {
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', description: 'Ideogram callback URL. Webhook signatures require raw-body verification in your receiver.', required: true }),
    textPrompt: textPromptProp,
    jsonPrompt: jsonPromptProp,
    resolution: v4ResolutionProp,
    renderingSpeed: renderingSpeedProp,
    enableCopyrightDetection: Property.Checkbox({ displayName: 'Enable Copyright Detection', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/v1/ideogram-v4/async/generate', {
      method: 'POST',
      query: { webhook_url: props.webhookUrl },
      body: await multipart(v4GenerationFields(props)),
    })
  },
})

const getGeneration = createAction({
  name: 'get_generation',
  displayName: 'Get Generation',
  description: 'Poll an asynchronous Ideogram generation by ID.',
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
  },
  async run(context) {
    const { generationId } = context.propsValue as { generationId: string }
    return ideogramRequest(context.auth, `/v1/generations/${encodeURIComponent(generationId)}`)
  },
})

const remixV4 = createAction({
  name: 'remix_v4',
  displayName: 'Remix V4',
  description: 'Remix an image with Ideogram 4.0.',
  requireAuth: true,
  props: {
    image: imageProp,
    textPrompt: Property.LongText({ displayName: 'Text Prompt', required: true }),
    imageWeight: Property.Number({ displayName: 'Image Weight', required: false }),
    resolution: v4ResolutionProp,
    renderingSpeed: renderingSpeedProp,
    enableCopyrightDetection: Property.Checkbox({ displayName: 'Enable Copyright Detection', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/v1/ideogram-v4/remix', {
      method: 'POST',
      body: await multipart({
        text_prompt: props.textPrompt,
        image_weight: props.imageWeight,
        resolution: props.resolution,
        rendering_speed: props.renderingSpeed,
        enable_copyright_detection: props.enableCopyrightDetection,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }, [{ field: 'image', file: props.image, filename: 'ideogram-remix-image' }]),
    })
  },
})

const magicPromptV4 = createAction({
  name: 'magic_prompt_v4',
  displayName: 'Magic Prompt V4',
  description: 'Generate an enhanced Ideogram 4.0 magic prompt.',
  requireAuth: true,
  props: {
    textPrompt: Property.LongText({ displayName: 'Text Prompt', required: true }),
    aspectRatio: Property.StaticDropdown({
      displayName: 'Aspect Ratio',
      required: false,
      defaultValue: 'AUTO',
      options: {
        options: ['AUTO', '1x4', '1x3', '1x2', '9x16', '10x16', '2x3', '3x4', '4x5', '1x1', '5x4', '4x3', '3x2', '16x10', '16x9', '2x1', '3x1', '4x1'].map(value => ({ label: value, value })),
      },
    }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/v1/ideogram-v4/magic-prompt', {
      method: 'POST',
      body: cleanObject({
        text_prompt: props.textPrompt,
        aspect_ratio: props.aspectRatio,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const describeV4 = createAction({
  name: 'describe_v4',
  displayName: 'Describe V4',
  description: 'Describe an image with Ideogram 4.0 and return a structured JSON prompt.',
  requireAuth: true,
  props: {
    image: Property.File({ displayName: 'Image File', required: true }),
    includeBBox: Property.Checkbox({ displayName: 'Include Bounding Boxes', required: false, defaultValue: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/v1/ideogram-v4/describe', {
      method: 'POST',
      body: await multipart({
        include_bbox: props.includeBBox,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }, [{ field: 'image_file', file: props.image, filename: 'ideogram-describe-image' }]),
    })
  },
})

const generateV3 = createAction({
  name: 'generate_v3',
  displayName: 'Generate V3',
  description: 'Generate images with Ideogram 3.0.',
  requireAuth: true,
  props: {
    prompt: promptProp,
    seed: Property.Number({ displayName: 'Seed', required: false }),
    resolution: Property.ShortText({ displayName: 'Resolution', description: 'Optional Ideogram V3 resolution such as 1024x1024.', required: false }),
    aspectRatio: v3AspectRatioProp,
    renderingSpeed: renderingSpeedWithFlashProp,
    magicPrompt: magicPromptProp,
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    numImages: Property.Number({ displayName: 'Number Of Images', required: false, defaultValue: 1 }),
    styleType: v3StyleTypeProp,
    stylePreset: Property.ShortText({ displayName: 'Style Preset', description: 'Optional current Ideogram V3 style preset.', required: false }),
    customModelUri: Property.ShortText({ displayName: 'Custom Model URI', description: 'Optional model/<model_name>/version/<version_name> URI.', required: false }),
    colorPalette: Property.Json({ displayName: 'Color Palette', required: false }),
    styleCodes: Property.Json({ displayName: 'Style Codes', description: 'Optional JSON array of style codes.', required: false }),
    enableCopyrightDetection: Property.Checkbox({ displayName: 'Enable Copyright Detection', required: false, defaultValue: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/v1/ideogram-v3/generate', {
      method: 'POST',
      body: await multipart(v3ImageFields(props)),
    })
  },
})

const generateTransparentV3 = createAction({
  name: 'generate_transparent_v3',
  displayName: 'Generate Transparent V3',
  description: 'Generate transparent-background images with Ideogram 3.0.',
  requireAuth: true,
  props: {
    prompt: promptProp,
    seed: Property.Number({ displayName: 'Seed', required: false }),
    upscaleFactor: Property.StaticDropdown({
      displayName: 'Upscale Factor',
      required: false,
      defaultValue: 'X1',
      options: { options: ['X1', 'X2', 'X4'].map(value => ({ label: value, value })) },
    }),
    aspectRatio: v3AspectRatioProp,
    renderingSpeed: renderingSpeedProp,
    magicPrompt: magicPromptProp,
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    numImages: Property.Number({ displayName: 'Number Of Images', required: false, defaultValue: 1 }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/v1/ideogram-v3/generate-transparent', {
      method: 'POST',
      body: await multipart({
        prompt: props.prompt,
        seed: props.seed,
        upscale_factor: props.upscaleFactor,
        aspect_ratio: props.aspectRatio,
        rendering_speed: props.renderingSpeed,
        magic_prompt: props.magicPrompt,
        negative_prompt: props.negativePrompt,
        num_images: props.numImages,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

function v3ImageEditAction(name: string, displayName: string, path: string, requiredMask = false) {
  return createAction({
    name,
    displayName,
    description: `${displayName} with Ideogram 3.0.`,
    requireAuth: true,
    props: {
      image: imageProp,
      mask: requiredMask ? Property.File({ displayName: 'Mask', required: true }) : Property.File({ displayName: 'Mask', required: false }),
      prompt: promptProp,
      imageWeight: Property.Number({ displayName: 'Image Weight', required: false }),
      seed: Property.Number({ displayName: 'Seed', required: false }),
      resolution: Property.ShortText({ displayName: 'Resolution', required: false }),
      aspectRatio: v3AspectRatioProp,
      renderingSpeed: renderingSpeedWithFlashProp,
      magicPrompt: magicPromptProp,
      negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
      numImages: Property.Number({ displayName: 'Number Of Images', required: false, defaultValue: 1 }),
      styleType: v3StyleTypeProp,
      stylePreset: Property.ShortText({ displayName: 'Style Preset', required: false }),
      colorPalette: Property.Json({ displayName: 'Color Palette', required: false }),
      styleCodes: Property.Json({ displayName: 'Style Codes', required: false }),
      additionalFields: additionalFieldsProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      return ideogramRequest(context.auth, path, {
        method: 'POST',
        body: await multipart({
          ...v3ImageFields(props),
          image_weight: props.imageWeight,
          enable_copyright_detection: undefined,
        }, [
          { field: 'image', file: props.image, filename: 'ideogram-image' },
          { field: 'mask', file: props.mask, filename: 'ideogram-mask' },
        ]),
      })
    },
  })
}

const inpaintV3 = v3ImageEditAction('inpaint_v3', 'Inpaint V3', '/v1/ideogram-v3/inpaint', true)
const remixV3 = v3ImageEditAction('remix_v3', 'Remix V3', '/v1/ideogram-v3/remix')
const replaceBackgroundV3 = v3ImageEditAction('replace_background_v3', 'Replace Background V3', '/v1/ideogram-v3/replace-background')

const reframeV3 = createAction({
  name: 'reframe_v3',
  displayName: 'Reframe V3',
  description: 'Reframe an image to a new Ideogram V3 resolution.',
  requireAuth: true,
  props: {
    image: imageProp,
    resolution: Property.ShortText({ displayName: 'Resolution', description: 'Required Ideogram V3 resolution such as 1024x1024.', required: true }),
    numImages: Property.Number({ displayName: 'Number Of Images', required: false, defaultValue: 1 }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    renderingSpeed: renderingSpeedWithFlashProp,
    stylePreset: Property.ShortText({ displayName: 'Style Preset', required: false }),
    colorPalette: Property.Json({ displayName: 'Color Palette', required: false }),
    styleCodes: Property.Json({ displayName: 'Style Codes', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/v1/ideogram-v3/reframe', {
      method: 'POST',
      body: await multipart({
        resolution: props.resolution,
        num_images: props.numImages,
        seed: props.seed,
        rendering_speed: props.renderingSpeed,
        style_preset: props.stylePreset,
        color_palette: props.colorPalette ? jsonObject(props.colorPalette, 'Color Palette') : undefined,
        style_codes: props.styleCodes,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }, [{ field: 'image', file: props.image, filename: 'ideogram-reframe-image' }]),
    })
  },
})

const layerizeTextV3 = createAction({
  name: 'layerize_text_v3',
  displayName: 'Layerize Text V3',
  description: 'Extract editable text layers from an image with Ideogram 3.0.',
  requireAuth: true,
  props: {
    image: imageProp,
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/v1/ideogram-v3/layerize-text', {
      method: 'POST',
      body: await multipart({
        prompt: props.prompt,
        seed: props.seed,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }, [{ field: 'image', file: props.image, filename: 'ideogram-layerize-image' }]),
    })
  },
})

const removeBackground = createAction({
  name: 'remove_background',
  displayName: 'Remove Background',
  description: 'Remove the background from an image using Ideogram.',
  requireAuth: true,
  props: {
    image: imageProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/v1/remove-background', {
      method: 'POST',
      body: await multipart(jsonObject(props.additionalFields, 'Additional Fields'), [{ field: 'image', file: props.image, filename: 'ideogram-background-image' }]),
    })
  },
})

const upscaleImage = createAction({
  name: 'upscale_image',
  displayName: 'Upscale Image',
  description: 'Upscale an image with Ideogram legacy upscale endpoint.',
  requireAuth: true,
  props: {
    image: Property.File({ displayName: 'Image File', required: true }),
    imageRequest: Property.Json({ displayName: 'Image Request', description: 'Official Ideogram upscale image_request JSON.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/upscale', {
      method: 'POST',
      body: await multipart({ image_request: jsonObject(props.imageRequest, 'Image Request') }, [{ field: 'image_file', file: props.image, filename: 'ideogram-upscale-image' }]),
    })
  },
})

const listModels = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'List custom Ideogram models for the authenticated user or organization.',
  requireAuth: true,
  props: {
    scope: Property.StaticDropdown({
      displayName: 'Scope',
      required: false,
      options: {
        options: [
          { label: 'Owned', value: 'owned' },
          { label: 'Shared', value: 'shared' },
        ],
      },
    }),
    status: Property.Json({ displayName: 'Statuses', description: 'Optional JSON array of model statuses.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return ideogramRequest(context.auth, '/models', {
      query: {
        scope: props.scope,
        status: props.status,
      },
    })
  },
})

const getModel = createAction({
  name: 'get_model',
  displayName: 'Get Model',
  description: 'Get details for a custom Ideogram model.',
  requireAuth: true,
  props: {
    modelId: Property.ShortText({ displayName: 'Model ID', required: true }),
  },
  async run(context) {
    const { modelId } = context.propsValue as { modelId: string }
    return ideogramRequest(context.auth, `/models/${encodeURIComponent(modelId)}`)
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom JSON API call to Ideogram. Non-GET methods require confirmation.',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under https://api.ideogram.ai.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord & { method: IdeogramMethod; path: string; confirmMutation?: boolean }
    requireMutationConfirmation(props.method, props.confirmMutation)
    return ideogramRequest(context.auth, props.path, {
      method: props.method,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'JSON Body'),
    })
  },
})

const asyncGenerationChangedTrigger = createTrigger({
  name: 'async_generation_changed',
  displayName: 'Async Generation Changed',
  description: 'Poll an Ideogram async generation ID and emit when its status or result changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
  },
  sampleData: {
    generation_id: 'Z2VuZXJhdGlvbl9pZA',
    status: 'completed',
    response_type: 'url',
    data: [{ url: 'https://example.com/generated.png' }],
  },
  async onEnable(context) {
    const { generationId } = context.propsValue as { generationId: string }
    await context.store.put(`ideogram:${generationId}:fingerprint`, '')
  },
  async onDisable(context) {
    const { generationId } = context.propsValue as { generationId: string }
    await context.store.delete(`ideogram:${generationId}:fingerprint`)
  },
  async run(context) {
    const { generationId } = context.propsValue as { generationId: string }
    const result = await ideogramRequest(context.auth, `/v1/generations/${encodeURIComponent(generationId)}`)
    const fingerprint = JSON.stringify(result)
    const key = `ideogram:${generationId}:fingerprint`
    const previous = (await context.store.get(key)) as string | null
    await context.store.put(key, fingerprint)
    return previous && previous !== fingerprint ? [result] : []
  },
})

export const ideogram = createPiece({
  displayName: 'Ideogram',
  description: 'Ideogram V4/V3 image generation, remixing, background tools, custom model lookup, and async polling.',
  logoUrl: 'https://weavz.io/integrations/ideogram.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Ideogram API key.',
    required: true,
  }),
  actions: [
    generateV4,
    startGenerateV4Async,
    getGeneration,
    remixV4,
    magicPromptV4,
    describeV4,
    generateV3,
    generateTransparentV3,
    inpaintV3,
    remixV3,
    reframeV3,
    replaceBackgroundV3,
    layerizeTextV3,
    removeBackground,
    upscaleImage,
    listModels,
    getModel,
    customApiCall,
  ],
  triggers: [asyncGenerationChangedTrigger],
})
