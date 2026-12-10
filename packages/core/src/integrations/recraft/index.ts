import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>
type RecraftMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

const API_BASE_URL = 'https://external.api.recraft.ai/v1'
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function safeJsonParse(value: string): unknown {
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
    const parsed = safeJsonParse(value)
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

function cleanPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Recraft API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(API_BASE_URL)) {
    throw new Error(`Recraft API path must be relative to ${API_BASE_URL}.`)
  }
  const withoutBase = trimmed.startsWith(API_BASE_URL) ? trimmed.slice(API_BASE_URL.length) : trimmed
  const withoutVersion = withoutBase.replace(/^\/?v1(\/|$)/, '/')
  return withoutVersion.startsWith('/') ? withoutVersion : `/${withoutVersion}`
}

function appendQuery(path: string, query?: JsonRecord): string {
  const url = new URL(`${API_BASE_URL}${cleanPath(path)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      if (value.length) url.searchParams.set(key, value.map(String).join(','))
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

async function recraftRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: RecraftMethod; query?: JsonRecord; body?: JsonRecord | FormData } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretTextValue(auth, 'Recraft API key')}`,
    Accept: 'application/json',
  }
  const body = options.body
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  if (body !== undefined && !isForm && method !== 'GET') headers['Content-Type'] = 'application/json'

  const response = await fetch(appendQuery(path, options.query), {
    method,
    headers,
    body: body === undefined || method === 'GET' ? undefined : isForm ? body : JSON.stringify(body),
  })
  const text = await response.text()
  const data = safeJsonParse(text)
  if (!response.ok) {
    const detail = isRecord(data) ? data.message || data.error || data : text || response.statusText
    throw new Error(`Recraft API error (${response.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
  }
  if (response.status === 204 || data === undefined) return { success: true, status: response.status } as T
  return data as T
}

async function appendFile(form: FormData, field: string, file: unknown, filename?: string): Promise<void> {
  if (file === undefined || file === null || file === '') return
  const resolved = await resolveFileInput(file, { defaultFilename: filename || field })
  form.append(field, new Blob([resolved.bytes], { type: resolved.mimeType }), filename || resolved.filename)
}

function appendBodyFields(form: FormData, body: JsonRecord): void {
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === null || value === '') continue
    form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
}

function requireConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

const responseFormatProp = Property.StaticDropdown({
  displayName: 'Response Format',
  required: false,
  defaultValue: 'url',
  options: { options: [{ label: 'URL', value: 'url' }, { label: 'Base64 JSON', value: 'b64_json' }] },
})

const modelProp = Property.ShortText({
  displayName: 'Model',
  description: 'Recraft model name such as recraftv4, recraftv4_vector, or a newer model from Recraft docs.',
  required: false,
})

const styleProp = Property.ShortText({
  displayName: 'Style',
  description: 'Built-in style or style category such as realistic_image, digital_illustration, vector_illustration, icon, or logo_raster.',
  required: false,
})

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional official Recraft API fields to merge into the request.',
  required: false,
})

const generateImageAction = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Generate a Recraft image from a text prompt.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    mode: Property.StaticDropdown({
      displayName: 'Output Constraint',
      required: false,
      defaultValue: 'any',
      options: {
        options: [
          { label: 'Any', value: 'any' },
          { label: 'Raster Only', value: 'raster' },
          { label: 'Vector Only', value: 'vector' },
        ],
      },
    }),
    model: modelProp,
    style: styleProp,
    styleId: Property.ShortText({ displayName: 'Style ID', required: false }),
    size: Property.ShortText({ displayName: 'Size', description: 'Aspect ratio such as 16:9 or dimensions such as 1024x1024.', required: false }),
    n: Property.Number({ displayName: 'Number Of Images', required: false, defaultValue: 1 }),
    negativePrompt: Property.LongText({ displayName: 'Negative Prompt', required: false }),
    randomSeed: Property.Number({ displayName: 'Random Seed', required: false }),
    responseFormat: responseFormatProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const mode = props.mode === 'raster' || props.mode === 'vector' ? `/${props.mode}` : ''
    return recraftRequest(context.auth, `/images/generations${mode}`, {
      method: 'POST',
      body: cleanObject({
        prompt: props.prompt,
        model: props.model,
        style: props.style,
        style_id: props.styleId,
        size: props.size,
        n: props.n,
        negative_prompt: props.negativePrompt,
        random_seed: props.randomSeed,
        response_format: props.responseFormat,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const createStyleAction = createAction({
  name: 'create_style',
  displayName: 'Create Style',
  description: 'Create a Recraft custom style from up to five reference images or source styles.',
  requireAuth: true,
  props: {
    style: Property.ShortText({ displayName: 'Base Style', required: true, defaultValue: 'digital_illustration' }),
    file1: Property.File({ displayName: 'Reference Image 1', required: false }),
    file2: Property.File({ displayName: 'Reference Image 2', required: false }),
    file3: Property.File({ displayName: 'Reference Image 3', required: false }),
    file4: Property.File({ displayName: 'Reference Image 4', required: false }),
    file5: Property.File({ displayName: 'Reference Image 5', required: false }),
    model: modelProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = new FormData()
    appendBodyFields(form, cleanObject({
      style: props.style,
      model: props.model,
      ...jsonObject(props.additionalFields, 'Additional Fields'),
    }))
    await appendFile(form, 'file1', props.file1)
    await appendFile(form, 'file2', props.file2)
    await appendFile(form, 'file3', props.file3)
    await appendFile(form, 'file4', props.file4)
    await appendFile(form, 'file5', props.file5)
    return recraftRequest(context.auth, '/styles', { method: 'POST', body: form })
  },
})

function imageEditAction(name: string, displayName: string, description: string, path: string, needsPrompt = true, needsMask = false) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      image: Property.File({ displayName: 'Image', required: true }),
      mask: needsMask ? Property.File({ displayName: 'Mask', required: true }) : Property.File({ displayName: 'Mask', required: false }),
      prompt: Property.LongText({ displayName: 'Prompt', required: needsPrompt }),
      model: modelProp,
      style: styleProp,
      size: Property.ShortText({ displayName: 'Size', required: false }),
      n: Property.Number({ displayName: 'Number Of Images', required: false }),
      responseFormat: responseFormatProp,
      additionalFields: additionalFieldsProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const form = new FormData()
      await appendFile(form, 'image', props.image)
      await appendFile(form, 'mask', props.mask)
      appendBodyFields(form, cleanObject({
        prompt: props.prompt,
        model: props.model,
        style: props.style,
        size: props.size,
        n: props.n,
        response_format: props.responseFormat,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }))
      return recraftRequest(context.auth, path, { method: 'POST', body: form })
    },
  })
}

const imageToImageAction = imageEditAction('image_to_image', 'Image To Image', 'Create an image variation guided by a prompt and input image.', '/images/imageToImage')
const inpaintAction = imageEditAction('inpaint_image', 'Inpaint Image', 'Regenerate masked regions of a Recraft image.', '/images/inpaint', true, true)
const outpaintAction = imageEditAction('outpaint_image', 'Outpaint Image', 'Extend an image using prompt, side margins, size, or zoom fields.', '/images/outpaint')
const replaceBackgroundAction = imageEditAction('replace_background', 'Replace Background', 'Replace the detected background according to a prompt.', '/images/replaceBackground')
const generateBackgroundAction = imageEditAction('generate_background', 'Generate Background', 'Generate background regions from an image and mask.', '/images/generateBackground', true, true)
const eraseRegionAction = imageEditAction('erase_region', 'Erase Region', 'Erase a masked image region.', '/images/eraseRegion', false, true)

function imageToolAction(name: string, displayName: string, description: string, path: string, extraProps: Record<string, any> = {}) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      image: Property.File({ displayName: 'Image', required: true }),
      responseFormat: responseFormatProp,
      ...extraProps,
      additionalFields: additionalFieldsProp,
    },
    async run(context) {
      const props = context.propsValue as JsonRecord
      const form = new FormData()
      await appendFile(form, 'file', props.image)
      appendBodyFields(form, cleanObject({
        response_format: props.responseFormat,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }))
      return recraftRequest(context.auth, path, { method: 'POST', body: form })
    },
  })
}

const vectorizeImageAction = imageToolAction('vectorize_image', 'Vectorize Image', 'Convert a raster image to SVG with Recraft.', '/images/vectorize')
const removeBackgroundAction = imageToolAction('remove_background', 'Remove Background', 'Remove background from a raster or SVG image.', '/images/removeBackground')
const crispUpscaleAction = imageToolAction('crisp_upscale', 'Crisp Upscale', 'Sharpen and upscale a raster image with Recraft crisp upscale.', '/images/crispUpscale')
const creativeUpscaleAction = imageToolAction('creative_upscale', 'Creative Upscale', 'Upscale and refine a raster image with Recraft creative upscale.', '/images/creativeUpscale')
const remixImageAction = createAction({
  name: 'remix_image',
  displayName: 'Remix Image',
  description: 'Generate visual variations of an image with Recraft variateImage.',
  requireAuth: true,
  props: {
    image: Property.File({ displayName: 'Image', required: true }),
    size: Property.ShortText({ displayName: 'Size', required: true, defaultValue: '1024x1024' }),
    n: Property.Number({ displayName: 'Number Of Variations', required: false, defaultValue: 1 }),
    responseFormat: responseFormatProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = new FormData()
    await appendFile(form, 'image', props.image)
    appendBodyFields(form, cleanObject({
      size: props.size,
      n: props.n,
      response_format: props.responseFormat,
      ...jsonObject(props.additionalFields, 'Additional Fields'),
    }))
    return recraftRequest(context.auth, '/images/variateImage', { method: 'POST', body: form })
  },
})

const enhancePromptAction = createAction({
  name: 'enhance_prompt',
  displayName: 'Enhance Prompt',
  description: 'Enhance a text prompt using Recraft prompt enhancement.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return recraftRequest(context.auth, '/prompts/enhance', {
      method: 'POST',
      body: cleanObject({ prompt: props.prompt, ...jsonObject(props.additionalFields, 'Additional Fields') }),
    })
  },
})

const getUserAction = createAction({
  name: 'get_user',
  displayName: 'Get User',
  description: 'Get Recraft account/user information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return recraftRequest(context.auth, '/users/me')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Recraft API v1 endpoint.',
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
    const method = String(props.method || 'GET').toUpperCase() as RecraftMethod
    if (MUTATION_METHODS.has(method)) requireConfirmation(props.confirmMutation, 'Confirm Mutation must be checked for non-GET Recraft API calls.')
    return recraftRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'Body'),
    })
  },
})

export const recraft = createPiece({
  displayName: 'Recraft',
  description: 'AI image generation, vector, style, background, and editing tools for design workflows.',
  logoUrl: 'https://weavz.io/integrations/recraft.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Recraft API key sent as a Bearer token.',
    required: true,
  }),
  actions: [
    generateImageAction,
    createStyleAction,
    imageToImageAction,
    inpaintAction,
    outpaintAction,
    replaceBackgroundAction,
    generateBackgroundAction,
    eraseRegionAction,
    vectorizeImageAction,
    removeBackgroundAction,
    crispUpscaleAction,
    creativeUpscaleAction,
    remixImageAction,
    enhancePromptAction,
    getUserAction,
    customApiCallAction,
  ],
  triggers: [],
})
