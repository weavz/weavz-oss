import { legacyPhotoroom } from './legacy-main'
import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

type JsonRecord = Record<string, unknown>
type PhotoRoomMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type PhotoRoomBase = 'image' | 'sdk'

const IMAGE_API_BASE_URL = 'https://image-api.photoroom.com'
const SDK_API_BASE_URL = 'https://sdk.photoroom.com'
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

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function baseUrl(base: PhotoRoomBase): string {
  return base === 'sdk' ? SDK_API_BASE_URL : IMAGE_API_BASE_URL
}

function cleanPath(path: string, base: PhotoRoomBase): string {
  const root = baseUrl(base)
  const trimmed = path.trim()
  if (!trimmed) throw new Error('PhotoRoom API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(root)) {
    throw new Error(`PhotoRoom API path must be relative to ${root}.`)
  }
  const withoutBase = trimmed.startsWith(root) ? trimmed.slice(root.length) : trimmed
  return withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
}

function appendQuery(path: string, base: PhotoRoomBase, query?: JsonRecord): string {
  const url = new URL(`${baseUrl(base)}${cleanPath(path, base)}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item))
      continue
    }
    url.searchParams.set(key, String(value))
  }
  return url.toString()
}

async function photoRoomRequest(
  auth: unknown,
  path: string,
  options: { base?: PhotoRoomBase; method?: PhotoRoomMethod; query?: JsonRecord; body?: FormData | JsonRecord } = {},
): Promise<unknown> {
  const method = options.method ?? 'GET'
  const base = options.base ?? 'image'
  const body = options.body
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const headers: Record<string, string> = {
    'x-api-key': secretTextValue(auth, 'PhotoRoom API key'),
    Accept: '*/*',
  }
  if (body !== undefined && !isForm && method !== 'GET') headers['Content-Type'] = 'application/json'

  const response = await fetch(appendQuery(path, base, options.query), {
    method,
    redirect: 'manual',
    headers,
    body: body === undefined || method === 'GET' ? undefined : isForm ? body : JSON.stringify(body),
  }).catch(() => { throw new Error('Photoroom request outcome unknown; check provider before retrying.') })
  if (!response.ok) throw new Error(`Photoroom request failed (${response.status}); check provider before retrying.`)
  // Bound the stream even when Content-Length is missing or dishonest. Keep the
  // established inline result shape for existing consumers of the v2 actions.
  const maxBytes = 8_000_000
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel().catch(() => {})
    throw new Error('PhotoRoom response exceeds the 8 MB limit; check usage before retrying.')
  }
  if (!response.body) throw new Error('PhotoRoom returned an empty response; check usage before retrying.')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.length
      if (size > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new Error('PhotoRoom response exceeds the 8 MB limit; check usage before retrying.')
      }
      chunks.push(part.value)
    }
  } finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  const contentType = response.headers.get('content-type') || 'application/octet-stream'
  if (contentType.includes('application/json')) return safeJsonParse(new TextDecoder().decode(bytes))
  return { contentType, sizeBytes: size, base64: bytesToBase64(bytes) }
}

async function appendFile(form: FormData, field: string, file: unknown, filename?: string): Promise<void> {
  if (file === undefined || file === null || file === '') return
  const resolved = await resolveFileInput(file, { defaultFilename: filename || field })
  form.append(field, new Blob([resolved.bytes], { type: resolved.mimeType }), filename || resolved.filename)
}

function flattenQuery(input: JsonRecord): JsonRecord {
  const output: JsonRecord = {}
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null || value === '') continue
    if (isRecord(value)) {
      for (const [nestedKey, nestedValue] of Object.entries(value)) {
        if (nestedValue !== undefined && nestedValue !== null && nestedValue !== '') output[`${key}.${nestedKey}`] = nestedValue
      }
    } else {
      output[key] = value
    }
  }
  return output
}

function requireConfirmation(value: unknown, message: string): void {
  if (value !== true) throw new Error(message)
}

const outputFormatProp = Property.StaticDropdown({
  displayName: 'Output Format',
  required: false,
  options: {
    options: [
      { label: 'PNG', value: 'png' },
      { label: 'JPEG', value: 'jpg' },
      { label: 'WebP', value: 'webp' },
    ],
  },
})

const getAccountAction = createAction({
  name: 'get_account',
  displayName: 'Get Account',
  description: 'Get PhotoRoom account, plan, and quota information.',
  requireAuth: true,
  props: {},
  async run(context) {
    return photoRoomRequest(context.auth, '/v2/account')
  },
})

const editImageFromUrlAction = createAction({
  name: 'edit_image_from_url',
  displayName: 'Edit Image From URL',
  description: 'Apply PhotoRoom Image Editing v2 operations to an image URL.',
  requireAuth: true,
  props: {
    imageUrl: Property.LongText({ displayName: 'Image URL', required: true }),
    outputFormat: outputFormatProp,
    removeBackground: Property.Checkbox({ displayName: 'Remove Background', required: false, defaultValue: true }),
    backgroundColor: Property.ShortText({ displayName: 'Background Color', description: 'Hex color or supported PhotoRoom value.', required: false }),
    shadow: Property.Checkbox({ displayName: 'Add Shadow', required: false, defaultValue: false }),
    relight: Property.Checkbox({ displayName: 'Relight', required: false, defaultValue: false }),
    upscale: Property.Checkbox({ displayName: 'Upscale', required: false, defaultValue: false }),
    textRemoval: Property.Checkbox({ displayName: 'Remove Text', required: false, defaultValue: false }),
    features: Property.Json({ displayName: 'Feature Parameters', description: 'Optional dotted or nested PhotoRoom v2 feature query params.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return photoRoomRequest(context.auth, '/v2/edit', {
      query: flattenQuery(cleanObject({
        imageUrl: props.imageUrl,
        format: props.outputFormat,
        removeBackground: props.removeBackground,
        backgroundColor: props.backgroundColor,
        shadow: props.shadow,
        relight: props.relight,
        upscale: props.upscale,
        textRemoval: props.textRemoval,
        ...jsonObject(props.features, 'Feature Parameters'),
      })),
    })
  },
})

const editImageUploadAction = createAction({
  name: 'edit_image_upload',
  displayName: 'Edit Uploaded Image',
  description: 'Upload an image to PhotoRoom Image Editing v2 and apply background, shadow, relight, upscale, or other features.',
  requireAuth: true,
  props: {
    image: Property.File({ displayName: 'Image', required: true }),
    outputFormat: outputFormatProp,
    removeBackground: Property.Checkbox({ displayName: 'Remove Background', required: false, defaultValue: true }),
    backgroundColor: Property.ShortText({ displayName: 'Background Color', required: false }),
    shadow: Property.Checkbox({ displayName: 'Add Shadow', required: false, defaultValue: false }),
    relight: Property.Checkbox({ displayName: 'Relight', required: false, defaultValue: false }),
    upscale: Property.Checkbox({ displayName: 'Upscale', required: false, defaultValue: false }),
    textRemoval: Property.Checkbox({ displayName: 'Remove Text', required: false, defaultValue: false }),
    features: Property.Json({ displayName: 'Feature Parameters', description: 'Optional dotted PhotoRoom v2 feature fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = new FormData()
    await appendFile(form, 'imageFile', props.image)
    for (const [key, value] of Object.entries(flattenQuery(cleanObject({
      format: props.outputFormat,
      removeBackground: props.removeBackground,
      backgroundColor: props.backgroundColor,
      shadow: props.shadow,
      relight: props.relight,
      upscale: props.upscale,
      textRemoval: props.textRemoval,
      ...jsonObject(props.features, 'Feature Parameters'),
    })))) {
      form.append(key, String(value))
    }
    return photoRoomRequest(context.auth, '/v2/edit', { method: 'POST', body: form })
  },
})

const removeBackgroundAction = createAction({
  name: 'remove_background',
  displayName: 'Remove Background',
  description: 'Remove an image background with PhotoRoom basic background removal.',
  requireAuth: true,
  props: {
    image: Property.File({ displayName: 'Image', required: true }),
    format: outputFormatProp,
    channels: Property.ShortText({ displayName: 'Channels', required: false }),
    backgroundColor: Property.ShortText({ displayName: 'Background Color', required: false }),
    size: Property.ShortText({ displayName: 'Size', required: false }),
    crop: Property.Checkbox({ displayName: 'Crop', required: false, defaultValue: false }),
    despill: Property.Checkbox({ displayName: 'Despill', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const form = new FormData()
    await appendFile(form, 'image_file', props.image)
    for (const [key, value] of Object.entries(cleanObject({
      format: props.format,
      channels: props.channels,
      bg_color: props.backgroundColor,
      size: props.size,
      crop: props.crop,
      despill: props.despill,
    }))) {
      form.append(key, String(value))
    }
    return photoRoomRequest(context.auth, '/v1/segment', { base: 'sdk', method: 'POST', body: form })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a PhotoRoom API endpoint on either the Image Editing or SDK API host.',
  requireAuth: true,
  props: {
    base: Property.StaticDropdown({
      displayName: 'API Host',
      required: true,
      defaultValue: 'image',
      options: { options: [{ label: 'Image API', value: 'image' }, { label: 'SDK API', value: 'sdk' }] },
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    query: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
    confirmMutation: Property.Checkbox({ displayName: 'Confirm Mutation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET').toUpperCase() as PhotoRoomMethod
    if (MUTATION_METHODS.has(method)) requireConfirmation(props.confirmMutation, 'Confirm Mutation must be checked for non-GET PhotoRoom API calls.')
    return photoRoomRequest(context.auth, String(props.path), {
      base: props.base === 'sdk' ? 'sdk' : 'image',
      method,
      query: jsonObject(props.query, 'Query Parameters'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'JSON Body'),
    })
  },
})

const legacyRemove = legacyPhotoroom.getAction('remove_background')!
const mergedRemove = createAction({
  name: 'remove_background', displayName: 'Remove Background', description: 'Remove a background using a file or base64 image.', requireAuth: true,
  props: { ...removeBackgroundAction.props, image: { ...removeBackgroundAction.props.image, required: false }, imageType: { ...legacyRemove.props.imageType, required: false }, base64: { ...legacyRemove.props.base64, required: false } } as any,
  async run(context) { const p = context.propsValue as any; if (p.base64 !== undefined && p.image !== undefined) throw new Error('Provide either an image file or base64 image.'); if (p.base64 !== undefined) return legacyRemove.run(context as never); if (!p.image) throw new Error('An image file or base64 image is required.'); return removeBackgroundAction.run(context as never) },
})
export const photoroom = createPiece({
  displayName: 'PhotoRoom',
  description: 'Product photo editing, background removal, relighting, shadows, text cleanup, and image export tools.',
  logoUrl: 'https://weavz.io/integrations/photoroom.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'PhotoRoom API key sent as x-api-key.',
    required: true,
  }),
  actions: [getAccountAction, editImageFromUrlAction, editImageUploadAction, mergedRemove, customApiCallAction],
  triggers: [],
})
