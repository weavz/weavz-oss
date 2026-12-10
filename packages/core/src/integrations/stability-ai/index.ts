import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>
type StabilityMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const API_BASE_URL = 'https://api.stability.ai'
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
  if (!trimmed) throw new Error('Stability AI API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Stability AI API path must be relative to ${API_BASE_URL}.`)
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

async function formFromFields(fields: JsonRecord, files: Array<{ field: string; file: unknown; filename: string }> = []): Promise<FormData> {
  const form = new FormData()
  appendFields(form, fields)
  for (const item of files) await appendFile(form, item.field, item.file, item.filename)
  return form
}

async function stabilityRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: {
    method?: StabilityMethod
    query?: JsonRecord
    body?: JsonRecord | FormData
    accept?: string
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const body = options.body
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method,
    headers: {
      Authorization: `Bearer ${secretTextValue(auth, 'Stability AI API key')}`,
      Accept: options.accept ?? 'application/json',
      ...(body && !isForm && method !== 'GET' ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body && method !== 'GET' ? (isForm ? body : JSON.stringify(body)) : undefined,
  })
  const contentType = response.headers.get('content-type') || 'application/octet-stream'

  if (contentType.includes('application/json')) {
    const text = await response.text()
    const parsed = parseJson(text)
    if (!response.ok && response.status !== 202) {
      throw new Error(`Stability AI API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
    }
    if (response.status === 202) {
      return cleanObject({ status: 'processing', httpStatus: response.status, response: parsed }) as T
    }
    return (parsed === undefined ? { success: true, status: response.status } : parsed) as T
  }

  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!response.ok && response.status !== 202) {
    const text = new TextDecoder().decode(bytes)
    throw new Error(`Stability AI API error (${response.status}): ${text || response.statusText}`)
  }
  if (response.status === 202) {
    return { status: 'processing', httpStatus: response.status } as T
  }
  return {
    contentType,
    sizeBytes: bytes.byteLength,
    base64: bytesToBase64(bytes),
  } as T
}

function requireMutationConfirmation(method: string, confirmMutation?: boolean): void {
  if (MUTATION_METHODS.has(method) && confirmMutation !== true) {
    throw new Error('Confirm Mutation must be checked for non-GET custom API calls.')
  }
}

function resultPath(kind: unknown): string {
  return kind === 'creative_upscale'
    ? '/v2beta/stable-image/upscale/creative/result'
    : '/v2beta/results'
}

const aspectRatioProp = Property.StaticDropdown({
  displayName: 'Aspect Ratio',
  required: false,
  defaultValue: '1:1',
  options: {
    options: ['21:9', '16:9', '3:2', '5:4', '1:1', '4:5', '2:3', '9:16', '9:21'].map(value => ({ label: value, value })),
  },
})

const outputFormatProp = Property.StaticDropdown({
  displayName: 'Output Format',
  required: false,
  defaultValue: 'png',
  options: {
    options: [
      { label: 'PNG', value: 'png' },
      { label: 'JPEG', value: 'jpeg' },
      { label: 'WebP', value: 'webp' },
    ],
  },
})

const stylePresetProp = Property.StaticDropdown({
  displayName: 'Style Preset',
  required: false,
  options: {
    options: [
      'enhance',
      'anime',
      'photographic',
      'digital-art',
      'comic-book',
      'fantasy-art',
      'line-art',
      'analog-film',
      'neon-punk',
      'isometric',
      'low-poly',
      'origami',
      'modeling-compound',
      'cinematic',
      '3d-model',
      'pixel-art',
      'tile-texture',
    ].map(value => ({ label: value, value })),
  },
})

const promptProp = Property.LongText({ displayName: 'Prompt', required: true })
const negativePromptProp = Property.LongText({ displayName: 'Negative Prompt', required: false })
const seedProp = Property.Number({ displayName: 'Seed', description: 'Use 0 or leave blank for a random seed.', required: false })
const imageFileProp = Property.File({ displayName: 'Image', description: 'Image URL, data URL, base64 payload, Blob, or inline file object.', required: true })
const optionalImageFileProp = Property.File({ displayName: 'Image', description: 'Optional image URL, data URL, base64 payload, Blob, or inline file object.', required: false })
const additionalFieldsProp = Property.Json({ displayName: 'Additional Fields', description: 'Optional official Stability API fields to merge into the multipart request.', required: false })

function generationAction(name: string, displayName: string, path: string, includeModel = false) {
  return createAction({
    name,
    displayName,
    description: `Generate an image with ${displayName}.`,
    requireAuth: true,
    props: {
      prompt: promptProp,
      negativePrompt: negativePromptProp,
      aspectRatio: aspectRatioProp,
      seed: seedProp,
      outputFormat: outputFormatProp,
      stylePreset: stylePresetProp,
      image: optionalImageFileProp,
      strength: Property.Number({ displayName: 'Image Strength', description: 'Used for image-to-image capable endpoints.', required: false }),
      model: includeModel
        ? Property.ShortText({ displayName: 'Model', description: 'Current SD3/SD3.5 model ID. Free text so new Stability models can be used without a platform deploy.', required: false, defaultValue: 'sd3.5-large' })
        : Property.ShortText({ displayName: 'Model', required: false }),
      cfgScale: includeModel ? Property.Number({ displayName: 'CFG Scale', required: false }) : Property.Number({ displayName: 'CFG Scale', required: false }),
      additionalFields: additionalFieldsProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const hasImage = props.image !== undefined && props.image !== null && props.image !== ''
      const form = await formFromFields({
        prompt: props.prompt,
        negative_prompt: props.negativePrompt,
        aspect_ratio: hasImage && includeModel ? undefined : props.aspectRatio,
        seed: props.seed,
        output_format: props.outputFormat,
        style_preset: props.stylePreset,
        mode: includeModel ? (hasImage ? 'image-to-image' : 'text-to-image') : undefined,
        strength: props.strength,
        model: includeModel ? props.model : undefined,
        cfg_scale: includeModel ? props.cfgScale : undefined,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }, [{ field: 'image', file: props.image, filename: 'stability-input-image' }])
      return stabilityRequest(context.auth, path, { method: 'POST', body: form })
    },
  })
}

function editAction(
  name: string,
  displayName: string,
  path: string,
  propsFactory: () => Record<string, any>,
  fieldsFactory: (props: JsonRecord) => JsonRecord,
  filesFactory: (props: JsonRecord) => Array<{ field: string; file: unknown; filename: string }> = props => [{ field: 'image', file: props.image, filename: 'stability-image' }],
) {
  return createAction({
    name,
    displayName,
    description: `${displayName} with Stability AI Stable Image.`,
    requireAuth: true,
    props: propsFactory(),
    async run(context) {
      const props = context.propsValue as JsonRecord
      const form = await formFromFields({
        ...fieldsFactory(props),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }, filesFactory(props))
      return stabilityRequest(context.auth, path, { method: 'POST', body: form })
    },
  })
}

const generateCoreImage = generationAction('generate_core_image', 'Generate Core Image', '/v2beta/stable-image/generate/core')
const generateUltraImage = generationAction('generate_ultra_image', 'Generate Ultra Image', '/v2beta/stable-image/generate/ultra')
const generateSd3Image = generationAction('generate_sd3_image', 'Generate SD3/SD3.5 Image', '/v2beta/stable-image/generate/sd3', true)

const eraseImage = editAction(
  'erase_image',
  'Erase Image',
  '/v2beta/stable-image/edit/erase',
  () => ({
    image: imageFileProp,
    prompt: Property.LongText({ displayName: 'Prompt', description: 'Optional erase instruction if required by your Stability endpoint version.', required: false }),
    mask: Property.File({ displayName: 'Mask', required: false }),
    growMask: Property.Number({ displayName: 'Grow Mask', required: false, defaultValue: 5 }),
    seed: seedProp,
    outputFormat: outputFormatProp,
    additionalFields: additionalFieldsProp,
  }),
  props => ({ prompt: props.prompt, grow_mask: props.growMask, seed: props.seed, output_format: props.outputFormat }),
  props => [
    { field: 'image', file: props.image, filename: 'stability-image' },
    { field: 'mask', file: props.mask, filename: 'stability-mask' },
  ],
)

const inpaintImage = editAction(
  'inpaint_image',
  'Inpaint Image',
  '/v2beta/stable-image/edit/inpaint',
  () => ({
    image: imageFileProp,
    mask: Property.File({ displayName: 'Mask', required: false }),
    prompt: promptProp,
    negativePrompt: negativePromptProp,
    growMask: Property.Number({ displayName: 'Grow Mask', required: false, defaultValue: 5 }),
    seed: seedProp,
    outputFormat: outputFormatProp,
    stylePreset: stylePresetProp,
    additionalFields: additionalFieldsProp,
  }),
  props => ({
    prompt: props.prompt,
    negative_prompt: props.negativePrompt,
    grow_mask: props.growMask,
    seed: props.seed,
    output_format: props.outputFormat,
    style_preset: props.stylePreset,
  }),
  props => [
    { field: 'image', file: props.image, filename: 'stability-image' },
    { field: 'mask', file: props.mask, filename: 'stability-mask' },
  ],
)

const outpaintImage = editAction(
  'outpaint_image',
  'Outpaint Image',
  '/v2beta/stable-image/edit/outpaint',
  () => ({
    image: imageFileProp,
    left: Property.Number({ displayName: 'Left Pixels', required: false, defaultValue: 0 }),
    right: Property.Number({ displayName: 'Right Pixels', required: false, defaultValue: 0 }),
    up: Property.Number({ displayName: 'Up Pixels', required: false, defaultValue: 0 }),
    down: Property.Number({ displayName: 'Down Pixels', required: false, defaultValue: 0 }),
    creativity: Property.Number({ displayName: 'Creativity', required: false }),
    prompt: Property.LongText({ displayName: 'Prompt', required: false }),
    seed: seedProp,
    outputFormat: outputFormatProp,
    stylePreset: stylePresetProp,
    additionalFields: additionalFieldsProp,
  }),
  props => ({
    left: props.left,
    right: props.right,
    up: props.up,
    down: props.down,
    creativity: props.creativity,
    prompt: props.prompt,
    seed: props.seed,
    output_format: props.outputFormat,
    style_preset: props.stylePreset,
  }),
)

const removeBackground = editAction(
  'remove_background',
  'Remove Background',
  '/v2beta/stable-image/edit/remove-background',
  () => ({
    image: imageFileProp,
    outputFormat: Property.StaticDropdown({
      displayName: 'Output Format',
      required: false,
      defaultValue: 'png',
      options: { options: [{ label: 'PNG', value: 'png' }, { label: 'WebP', value: 'webp' }] },
    }),
    additionalFields: additionalFieldsProp,
  }),
  props => ({ output_format: props.outputFormat }),
)

const searchAndReplace = editAction(
  'search_and_replace',
  'Search And Replace',
  '/v2beta/stable-image/edit/search-and-replace',
  () => ({
    image: imageFileProp,
    searchPrompt: Property.LongText({ displayName: 'Search Prompt', required: true }),
    prompt: promptProp,
    negativePrompt: negativePromptProp,
    growMask: Property.Number({ displayName: 'Grow Mask', required: false, defaultValue: 3 }),
    seed: seedProp,
    outputFormat: outputFormatProp,
    stylePreset: stylePresetProp,
    additionalFields: additionalFieldsProp,
  }),
  props => ({
    search_prompt: props.searchPrompt,
    prompt: props.prompt,
    negative_prompt: props.negativePrompt,
    grow_mask: props.growMask,
    seed: props.seed,
    output_format: props.outputFormat,
    style_preset: props.stylePreset,
  }),
)

const searchAndRecolor = editAction(
  'search_and_recolor',
  'Search And Recolor',
  '/v2beta/stable-image/edit/search-and-recolor',
  () => ({
    image: imageFileProp,
    selectPrompt: Property.LongText({ displayName: 'Select Prompt', required: true }),
    prompt: promptProp,
    negativePrompt: negativePromptProp,
    growMask: Property.Number({ displayName: 'Grow Mask', required: false, defaultValue: 3 }),
    seed: seedProp,
    outputFormat: outputFormatProp,
    stylePreset: stylePresetProp,
    additionalFields: additionalFieldsProp,
  }),
  props => ({
    select_prompt: props.selectPrompt,
    prompt: props.prompt,
    negative_prompt: props.negativePrompt,
    grow_mask: props.growMask,
    seed: props.seed,
    output_format: props.outputFormat,
    style_preset: props.stylePreset,
  }),
)

const replaceBackgroundAndRelight = editAction(
  'start_replace_background_and_relight',
  'Start Replace Background And Relight',
  '/v2beta/stable-image/edit/replace-background-and-relight',
  () => ({
    subjectImage: Property.File({ displayName: 'Subject Image', required: true }),
    backgroundReference: Property.File({ displayName: 'Background Reference', required: false }),
    lightReference: Property.File({ displayName: 'Light Reference', required: false }),
    backgroundPrompt: Property.LongText({ displayName: 'Background Prompt', required: false }),
    foregroundPrompt: Property.LongText({ displayName: 'Foreground Prompt', required: false }),
    negativePrompt: negativePromptProp,
    preserveOriginalSubject: Property.Number({ displayName: 'Preserve Original Subject', required: false }),
    originalBackgroundDepth: Property.Number({ displayName: 'Original Background Depth', required: false }),
    keepOriginalBackground: Property.Checkbox({ displayName: 'Keep Original Background', required: false, defaultValue: false }),
    lightSourceDirection: Property.StaticDropdown({
      displayName: 'Light Source Direction',
      required: false,
      options: { options: ['left', 'right', 'above', 'below'].map(value => ({ label: value, value })) },
    }),
    lightSourceStrength: Property.Number({ displayName: 'Light Source Strength', required: false }),
    seed: seedProp,
    outputFormat: outputFormatProp,
    additionalFields: additionalFieldsProp,
  }),
  props => ({
    background_prompt: props.backgroundPrompt,
    foreground_prompt: props.foregroundPrompt,
    negative_prompt: props.negativePrompt,
    preserve_original_subject: props.preserveOriginalSubject,
    original_background_depth: props.originalBackgroundDepth,
    keep_original_background: props.keepOriginalBackground === true ? 'true' : undefined,
    light_source_direction: props.lightSourceDirection,
    light_source_strength: props.lightSourceStrength,
    seed: props.seed,
    output_format: props.outputFormat,
  }),
  props => [
    { field: 'subject_image', file: props.subjectImage, filename: 'stability-subject' },
    { field: 'background_reference', file: props.backgroundReference, filename: 'stability-background' },
    { field: 'light_reference', file: props.lightReference, filename: 'stability-light' },
  ],
)

function controlAction(name: string, displayName: string, path: string, mode: 'control' | 'style' | 'transfer') {
  return editAction(
    name,
    displayName,
    path,
    () => ({
      image: mode === 'transfer' ? Property.File({ displayName: 'Initial Image', required: true }) : imageFileProp,
      styleImage: mode === 'transfer' ? Property.File({ displayName: 'Style Image', required: true }) : Property.File({ displayName: 'Style Image', required: false }),
      prompt: mode === 'transfer' ? Property.LongText({ displayName: 'Prompt', required: false }) : promptProp,
      negativePrompt: negativePromptProp,
      aspectRatio: mode === 'style' ? aspectRatioProp : Property.ShortText({ displayName: 'Aspect Ratio', required: false }),
      controlStrength: mode === 'control' ? Property.Number({ displayName: 'Control Strength', required: false, defaultValue: 0.7 }) : Property.Number({ displayName: 'Control Strength', required: false }),
      fidelity: mode === 'style' ? Property.Number({ displayName: 'Fidelity', required: false, defaultValue: 0.5 }) : Property.Number({ displayName: 'Fidelity', required: false }),
      styleStrength: mode === 'transfer' ? Property.Number({ displayName: 'Style Strength', required: false, defaultValue: 1 }) : Property.Number({ displayName: 'Style Strength', required: false }),
      compositionFidelity: mode === 'transfer' ? Property.Number({ displayName: 'Composition Fidelity', required: false, defaultValue: 0.9 }) : Property.Number({ displayName: 'Composition Fidelity', required: false }),
      changeStrength: mode === 'transfer' ? Property.Number({ displayName: 'Change Strength', required: false, defaultValue: 0.9 }) : Property.Number({ displayName: 'Change Strength', required: false }),
      seed: seedProp,
      outputFormat: outputFormatProp,
      stylePreset: mode === 'transfer' ? Property.ShortText({ displayName: 'Style Preset', required: false }) : stylePresetProp,
      additionalFields: additionalFieldsProp,
    }),
    props => ({
      prompt: props.prompt,
      negative_prompt: props.negativePrompt,
      aspect_ratio: props.aspectRatio,
      control_strength: props.controlStrength,
      fidelity: props.fidelity,
      style_strength: props.styleStrength,
      composition_fidelity: props.compositionFidelity,
      change_strength: props.changeStrength,
      seed: props.seed,
      output_format: props.outputFormat,
      style_preset: props.stylePreset,
    }),
    props => mode === 'transfer'
      ? [
          { field: 'init_image', file: props.image, filename: 'stability-init-image' },
          { field: 'style_image', file: props.styleImage, filename: 'stability-style-image' },
        ]
      : [{ field: 'image', file: props.image, filename: 'stability-control-image' }],
  )
}

const controlSketch = controlAction('control_sketch', 'Control Sketch', '/v2beta/stable-image/control/sketch', 'control')
const controlStructure = controlAction('control_structure', 'Control Structure', '/v2beta/stable-image/control/structure', 'control')
const controlStyle = controlAction('control_style', 'Control Style', '/v2beta/stable-image/control/style', 'style')
const styleTransfer = controlAction('style_transfer', 'Style Transfer', '/v2beta/stable-image/control/style-transfer', 'transfer')

const upscaleFast = editAction(
  'upscale_fast',
  'Upscale Fast',
  '/v2beta/stable-image/upscale/fast',
  () => ({ image: imageFileProp, outputFormat: outputFormatProp, additionalFields: additionalFieldsProp }),
  props => ({ output_format: props.outputFormat }),
)

const upscaleConservative = editAction(
  'upscale_conservative',
  'Upscale Conservative',
  '/v2beta/stable-image/upscale/conservative',
  () => ({
    image: imageFileProp,
    prompt: promptProp,
    negativePrompt: negativePromptProp,
    creativity: Property.Number({ displayName: 'Creativity', required: false, defaultValue: 0.35 }),
    seed: seedProp,
    outputFormat: outputFormatProp,
    additionalFields: additionalFieldsProp,
  }),
  props => ({
    prompt: props.prompt,
    negative_prompt: props.negativePrompt,
    creativity: props.creativity,
    seed: props.seed,
    output_format: props.outputFormat,
  }),
)

const startCreativeUpscale = editAction(
  'start_creative_upscale',
  'Start Creative Upscale',
  '/v2beta/stable-image/upscale/creative',
  () => ({
    image: imageFileProp,
    prompt: promptProp,
    negativePrompt: negativePromptProp,
    creativity: Property.Number({ displayName: 'Creativity', required: false, defaultValue: 0.3 }),
    seed: seedProp,
    outputFormat: outputFormatProp,
    stylePreset: stylePresetProp,
    additionalFields: additionalFieldsProp,
  }),
  props => ({
    prompt: props.prompt,
    negative_prompt: props.negativePrompt,
    creativity: props.creativity,
    seed: props.seed,
    output_format: props.outputFormat,
    style_preset: props.stylePreset,
  }),
)

function threeDAction(name: string, displayName: string, path: string, includeSpar3d = false) {
  return createAction({
    name,
    displayName,
    description: `${displayName} from a single image. Returns GLB bytes as base64.`,
    requireAuth: true,
    props: {
      image: imageFileProp,
      textureResolution: Property.StaticDropdown({
        displayName: 'Texture Resolution',
        required: false,
        defaultValue: '1024',
        options: { options: ['512', '1024', '2048'].map(value => ({ label: value, value })) },
      }),
      foregroundRatio: Property.Number({ displayName: 'Foreground Ratio', required: false }),
      remesh: Property.StaticDropdown({
        displayName: 'Remesh',
        required: false,
        defaultValue: 'none',
        options: { options: ['none', 'triangle', 'quad'].map(value => ({ label: value, value })) },
      }),
      vertexCount: includeSpar3d ? Property.Number({ displayName: 'Vertex Count', required: false }) : Property.Number({ displayName: 'Vertex Count', required: false }),
      targetType: includeSpar3d
        ? Property.StaticDropdown({
            displayName: 'Target Type',
            required: false,
            defaultValue: 'none',
            options: { options: ['none', 'vertex', 'face'].map(value => ({ label: value, value })) },
          })
        : Property.ShortText({ displayName: 'Target Type', required: false }),
      targetCount: includeSpar3d ? Property.Number({ displayName: 'Target Count', required: false }) : Property.Number({ displayName: 'Target Count', required: false }),
      guidanceScale: includeSpar3d ? Property.Number({ displayName: 'Guidance Scale', required: false }) : Property.Number({ displayName: 'Guidance Scale', required: false }),
      seed: includeSpar3d ? seedProp : Property.Number({ displayName: 'Seed', required: false }),
      additionalFields: additionalFieldsProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const form = await formFromFields({
        texture_resolution: props.textureResolution,
        foreground_ratio: props.foregroundRatio,
        remesh: props.remesh,
        vertex_count: includeSpar3d ? undefined : props.vertexCount,
        target_type: includeSpar3d ? props.targetType : undefined,
        target_count: includeSpar3d ? props.targetCount : undefined,
        guidance_scale: includeSpar3d ? props.guidanceScale : undefined,
        seed: includeSpar3d ? props.seed : undefined,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }, [{ field: 'image', file: props.image, filename: 'stability-3d-input' }])
      return stabilityRequest(context.auth, path, { method: 'POST', body: form, accept: 'model/gltf-binary' })
    },
  })
}

const stableFast3d = threeDAction('stable_fast_3d', 'Stable Fast 3D', '/v2beta/3d/stable-fast-3d')
const stablePointAware3d = threeDAction('stable_point_aware_3d', 'Stable Point Aware 3D', '/v2beta/3d/stable-point-aware-3d', true)

const getAsyncResult = createAction({
  name: 'get_async_result',
  displayName: 'Get Async Result',
  description: 'Fetch the result for an async Stability generation ID. Returns processing status for HTTP 202.',
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
    resultKind: Property.StaticDropdown({
      displayName: 'Result Kind',
      required: false,
      defaultValue: 'general',
      options: {
        options: [
          { label: 'General Result', value: 'general' },
          { label: 'Creative Upscale Result', value: 'creative_upscale' },
        ],
      },
    }),
    accept: Property.ShortText({ displayName: 'Accept Header', required: false, defaultValue: 'application/json' }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return stabilityRequest(context.auth, `${resultPath(props.resultKind)}/${encodeURIComponent(String(props.generationId))}`, {
      accept: String(props.accept || 'application/json'),
    })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom Stability AI API call. Non-GET methods require confirmation.',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path under https://api.stability.ai.', required: true }),
    query: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
    accept: Property.ShortText({ displayName: 'Accept Header', required: false, defaultValue: 'application/json' }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord & { method: StabilityMethod; path: string; confirmMutation?: boolean }
    requireMutationConfirmation(props.method, props.confirmMutation)
    return stabilityRequest(context.auth, props.path, {
      method: props.method,
      query: jsonObject(props.query, 'Query Params'),
      body: props.method === 'GET' ? undefined : jsonObject(props.body, 'JSON Body'),
      accept: String(props.accept || 'application/json'),
    })
  },
})

const asyncResultChangedTrigger = createTrigger({
  name: 'async_result_changed',
  displayName: 'Async Result Changed',
  description: 'Poll a Stability async generation ID and emit when its status or result changes.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    generationId: Property.ShortText({ displayName: 'Generation ID', required: true }),
    resultKind: Property.StaticDropdown({
      displayName: 'Result Kind',
      required: false,
      defaultValue: 'general',
      options: {
        options: [
          { label: 'General Result', value: 'general' },
          { label: 'Creative Upscale Result', value: 'creative_upscale' },
        ],
      },
    }),
  },
  sampleData: {
    status: 'complete',
    generationId: 'a6dc6c6e20acda010fe14d71f180658f2896ed9b4ec25aa99a6ff06c796987c4',
    result: { finish_reason: 'SUCCESS' },
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    await context.store.put(`stability:${props.generationId}:fingerprint`, '')
  },
  async onDisable(context) {
    const props = context.propsValue as JsonRecord
    await context.store.delete(`stability:${props.generationId}:fingerprint`)
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const generationId = String(props.generationId)
    const result = await stabilityRequest(context.auth, `${resultPath(props.resultKind)}/${encodeURIComponent(generationId)}`, { accept: 'application/json' })
    const fingerprint = JSON.stringify(result)
    const key = `stability:${generationId}:fingerprint`
    const previous = (await context.store.get(key)) as string | null
    await context.store.put(key, fingerprint)
    return previous && previous !== fingerprint ? [{ generationId, result }] : []
  },
})

export const stabilityAi = createPiece({
  displayName: 'Stability AI',
  description: 'Stable Image generation, editing, control, upscaling, async result polling, and 3D asset generation.',
  logoUrl: 'https://weavz.io/integrations/stability-ai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Stability AI API key.',
    required: true,
  }),
  actions: [
    generateCoreImage,
    generateUltraImage,
    generateSd3Image,
    eraseImage,
    inpaintImage,
    outpaintImage,
    removeBackground,
    searchAndReplace,
    searchAndRecolor,
    replaceBackgroundAndRelight,
    controlSketch,
    controlStructure,
    controlStyle,
    styleTransfer,
    upscaleFast,
    upscaleConservative,
    startCreativeUpscale,
    stableFast3d,
    stablePointAware3d,
    getAsyncResult,
    customApiCall,
  ],
  triggers: [asyncResultChangedTrigger],
})
