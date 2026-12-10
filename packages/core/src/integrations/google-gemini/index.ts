import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { aiProviderModelProp } from '../ai-model-catalog'
import { resolveFileInput } from '../file-inputs'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
const UPLOAD_BASE_URL = 'https://generativelanguage.googleapis.com/upload/v1beta'

function googleUrl(value: string, label: string): string {
  let url: URL
  try { url = new URL(value) } catch { throw new Error(`${label} must be a valid Google API URL.`) }
  if (url.origin !== 'https://generativelanguage.googleapis.com' || url.username || url.password) throw new Error(`${label} must use the Gemini API origin.`)
  return url.toString()
}

type JsonRecord = Record<string, unknown>

async function geminiRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const separator = path.includes('?') ? '&' : '?'
  const url = `${BASE_URL}${path}${separator}key=${encodeURIComponent(apiKey)}`
  const response = await fetch(url, {
    method,
    redirect: 'manual',
    headers: { 'Content-Type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    throw new Error(`Gemini API error (${response.status})`)
  }
  return response.json()
}

async function geminiHeaderRequest(apiKey: string, path: string, method = 'GET', body?: unknown) {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  const response = await fetch(`${BASE_URL}${cleanPath}`, {
    method,
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    throw new Error(`Gemini API error (${response.status})`)
  }
  return response.json()
}

async function geminiDownload(apiKey: string, uri: string) {
  const response = await fetch(googleUrl(uri, 'Video URI'), {
    headers: { 'x-goog-api-key': apiKey },
    redirect: 'manual',
  })
  if (!response.ok) {
    throw new Error(`Gemini file download error (${response.status})`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  const base64 = btoa(binary)
  const mimeType = response.headers.get('content-type') || 'video/mp4'
  return {
    uri,
    mimeType,
    sizeBytes: bytes.byteLength,
    base64,
    dataUri: `data:${mimeType};base64,${base64}`,
  }
}

async function geminiInteractionRequest(apiKey: string, body: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}/interactions`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Gemini Interactions API error (${response.status}): ${error}`)
  }
  return response.json()
}

function safeJsonObject(value: unknown, label: string): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error()
      return parsed as Record<string, unknown>
    } catch {
      throw new Error(`${label} must be a JSON object.`)
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be a JSON object.`)
  return value as Record<string, unknown>
}

function safeJsonValue(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    try {
      return JSON.parse(value)
    } catch {
      throw new Error(`${label} must be valid JSON.`)
    }
  }
  return value
}

function safeJsonArray(value: unknown, label: string): unknown[] {
  const parsed = safeJsonValue(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function rejectExternalUrl(): never {
  throw new Error('External URLs are unavailable. Provide inline file data or a Gemini File URI instead.')
}

async function safeGeminiFileInput(input: unknown): Promise<unknown> {
  if (typeof input === 'string' && /^https?:\/\//i.test(input.trim())) rejectExternalUrl()
  if (input && typeof input === 'object' && !Array.isArray(input) && !(input instanceof Blob) && !(input instanceof ArrayBuffer) && !ArrayBuffer.isView(input)) {
    const obj = input as Record<string, unknown>
    if (typeof obj.base64 === 'string') return input
    if (obj.data !== undefined) return { ...obj, data: await safeGeminiFileInput(obj.data) }
    if (obj.content !== undefined) return { ...obj, content: await safeGeminiFileInput(obj.content) }
    if (typeof obj.url === 'string') rejectExternalUrl()
  }
  return input
}

function inlineData(value: string, fallbackMimeType: string, mimeType?: string): { mimeType: string; data: string } {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]*={0,2})$/i.exec(value)
  if (!match || !match[2] || match[2].length % 4 !== 0) return rejectExternalUrl()
  try { atob(match[2]) } catch { throw new Error('Invalid inline base64 data.') }
  return { mimeType: mimeType || match[1] || fallbackMimeType, data: match[2] }
}

async function imageUrlPart(value: string, mimeType?: string): Promise<Record<string, unknown>> {
  const part = inlineData(value, 'image/png', mimeType)
  return { type: 'image', mime_type: part.mimeType, data: part.data }
}

async function inlineMediaObject(value: string, fallbackMimeType: string, mimeType?: string): Promise<Record<string, unknown>> {
  return { inlineData: inlineData(value, fallbackMimeType, mimeType) }
}

function fileMediaObject(fileUri: string, mimeType?: string): Record<string, unknown> {
  return {
    fileData: compactObject({
      fileUri,
      mimeType,
    }),
  }
}

async function mediaObjectFromProps(url?: string, fileUri?: string, mimeType?: string, fallbackMimeType = 'image/png'): Promise<Record<string, unknown> | undefined> {
  if (url && fileUri) throw new Error('Provide either a media URL or a Gemini File URI, not both.')
  if (url) return inlineMediaObject(url, fallbackMimeType, mimeType)
  if (fileUri) return fileMediaObject(fileUri, mimeType)
  return undefined
}

async function referenceImagesFromProps(value: unknown): Promise<Record<string, unknown>[]> {
  if (value === undefined || value === null || value === '') return []
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(parsed)) throw new Error('Reference Images must be a JSON array.')
  const refs: Record<string, unknown>[] = []
  for (const item of parsed) {
    if (typeof item === 'string') {
      refs.push({ image: await inlineMediaObject(item, 'image/png'), referenceType: 'asset' })
      continue
    }
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Each reference image must be a URL string or object.')
    const ref = item as JsonRecord
    if (ref.image && typeof ref.image === 'object') {
      refs.push(compactObject({ image: ref.image, referenceType: ref.referenceType || ref.reference_type || 'asset' }))
      continue
    }
    const url = typeof ref.url === 'string' ? ref.url : undefined
    const fileUri = typeof ref.fileUri === 'string' ? ref.fileUri : typeof ref.file_uri === 'string' ? ref.file_uri : undefined
    const mimeType = typeof ref.mimeType === 'string' ? ref.mimeType : typeof ref.mime_type === 'string' ? ref.mime_type : undefined
    const image = await mediaObjectFromProps(url, fileUri, mimeType, 'image/png')
    if (!image) throw new Error('Each reference image object needs url, fileUri, or image.')
    refs.push(compactObject({ image, referenceType: ref.referenceType || ref.reference_type || 'asset' }))
  }
  return refs
}

async function imagePartsFromReferences(value: unknown): Promise<Record<string, unknown>[]> {
  if (value === undefined || value === null || value === '') return []
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!Array.isArray(parsed)) throw new Error('Reference Images must be a JSON array.')
  const parts: Record<string, unknown>[] = []
  for (const item of parsed) {
    if (typeof item === 'string') {
      parts.push(await imageUrlPart(item))
      continue
    }
    const ref = item as { url?: unknown; mime_type?: unknown; mimeType?: unknown }
    if (typeof ref.url !== 'string' || !ref.url) throw new Error('Each reference image must be a URL string or an object with a url field.')
    parts.push(await imageUrlPart(ref.url, typeof ref.mime_type === 'string' ? ref.mime_type : typeof ref.mimeType === 'string' ? ref.mimeType : undefined))
  }
  return parts
}

function imageResponseFormat(value: unknown): Record<string, unknown> {
  const format = safeJsonObject(value, 'Response Format')
  return {
    type: 'image',
    ...format,
  }
}

function imageGenerationConfig(value: unknown): Record<string, unknown> {
  return safeJsonObject(value, 'Generation Config')
}

function googleSearchTool(enabled?: boolean, includeImageSearch?: boolean): Record<string, unknown>[] | undefined {
  if (!enabled) return undefined
  return [{
    type: 'google_search',
    search_types: includeImageSearch ? ['web_search', 'image_search'] : ['web_search'],
  }]
}

function compactObject(values: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue
    result[key] = value
  }
  return result
}

function operationPath(operationName: string): string {
  const clean = operationName.trim().replace(/^\/+/, '')
  if (!clean) throw new Error('Operation Name is required.')
  return `/${clean}`
}

function modelPathId(model: unknown): string {
  const clean = String(model || '').trim().replace(/^models\//, '')
  if (!clean) throw new Error('Model is required.')
  return clean
}

function generatedVideoUris(operation: unknown): string[] {
  if (!operation || typeof operation !== 'object' || Array.isArray(operation)) return []
  const response = (operation as JsonRecord).response
  if (!response || typeof response !== 'object' || Array.isArray(response)) return []
  const generateVideoResponse = (response as JsonRecord).generateVideoResponse
  if (!generateVideoResponse || typeof generateVideoResponse !== 'object' || Array.isArray(generateVideoResponse)) return []
  const samples = (generateVideoResponse as JsonRecord).generatedSamples
  if (!Array.isArray(samples)) return []
  return samples.map(sample => {
    const video = sample && typeof sample === 'object' && !Array.isArray(sample) ? (sample as JsonRecord).video : undefined
    return video && typeof video === 'object' && !Array.isArray(video) ? String((video as JsonRecord).uri || '') : ''
  }).filter(Boolean)
}

function operationFailed(operation: unknown): boolean {
  if (!operation || typeof operation !== 'object' || Array.isArray(operation)) return false
  return Boolean((operation as JsonRecord).error)
}

function requireConfirmation(value: unknown, expected: string): void {
  if (value !== expected) throw new Error(`Confirmation must exactly equal "${expected}"`)
}

const generateContentAction = createAction({
  name: 'generate_content',
  displayName: 'Generate Content',
  description: 'Generate content using a Gemini model',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('google', 'language', {
      description: 'The Gemini language model to use. Options refresh from the current model catalog when available.',
    }),
    contents: Property.LongText({
      displayName: 'Contents',
      description: 'Text prompt or JSON array of content parts (e.g., [{"role":"user","parts":[{"text":"Hello"}]}])',
      required: true,
    }),
    temperature: Property.Number({
      displayName: 'Temperature',
      description: 'Controls randomness (0.0 to 2.0)',
      required: false,
    }),
    maxOutputTokens: Property.Number({
      displayName: 'Max Output Tokens',
      description: 'Maximum number of tokens to generate',
      required: false,
    }),
    systemInstruction: Property.LongText({
      displayName: 'System Instruction',
      description: 'Optional system instruction for the model',
      required: false,
    }),
  },
  async run(context) {
    const { model, contents, temperature, maxOutputTokens, systemInstruction } = context.propsValue as unknown as {
      model: string; contents: string; temperature?: number; maxOutputTokens?: number; systemInstruction?: string
    }
    const apiKey = secretTextValue(context.auth, 'Gemini API key')

    let parsedContents: unknown
    try {
      parsedContents = JSON.parse(contents)
    } catch {
      parsedContents = [{ role: 'user', parts: [{ text: contents }] }]
    }

    const body: Record<string, unknown> = { contents: parsedContents }
    if (temperature !== undefined || maxOutputTokens !== undefined) {
      const config: Record<string, unknown> = {}
      if (temperature !== undefined) config.temperature = temperature
      if (maxOutputTokens !== undefined) config.maxOutputTokens = maxOutputTokens
      body.generationConfig = config
    }
    if (systemInstruction) {
      body.systemInstruction = { parts: [{ text: systemInstruction }] }
    }
    return geminiRequest(apiKey, `/models/${model}:generateContent`, 'POST', body)
  },
})

const generateEmbeddingAction = createAction({
  name: 'generate_embedding',
  displayName: 'Generate Embedding',
  description: 'Generate an embedding for the given text',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('google', 'embedding', {
      description: 'The Gemini embedding model to use.',
    }),
    text: Property.LongText({
      displayName: 'Text',
      description: 'The text to embed',
      required: true,
    }),
  },
  async run(context) {
    const { model, text } = context.propsValue as unknown as { model: string; text: string }
    return geminiRequest(secretTextValue(context.auth, 'Gemini API key'), `/models/${model}:embedContent`, 'POST', {
      content: { parts: [{ text }] },
    })
  },
})

const generateImageAction = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Generate or edit an image with Gemini Nano Banana image models.',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('google', 'image', {
      required: true,
      description: 'Gemini image model, including Nano Banana and Nano Banana Pro when available.',
    }),
    prompt: Property.LongText({
      displayName: 'Prompt',
      description: 'Image generation or editing instruction.',
      required: true,
    }),
    imageUrl: Property.ShortText({
      displayName: 'Source Image URL',
      description: 'Optional public or signed image URL for image editing or style/reference input.',
      required: false,
    }),
    imageMimeType: Property.ShortText({
      displayName: 'Source Image MIME Type',
      description: 'Optional MIME type override, for example image/png or image/jpeg.',
      required: false,
    }),
    referenceImages: Property.Json({
      displayName: 'Reference Images',
      description: 'Optional JSON array of image URLs or objects like {"url":"https://...","mime_type":"image/png"}. Gemini 3 image models support multiple reference images.',
      required: false,
    }),
    responseFormat: Property.Json({
      displayName: 'Response Format',
      description: 'Optional Interactions API response_format fields such as {"type":"image","aspect_ratio":"16:9","image_size":"2K","mime_type":"image/png"}.',
      required: false,
    }),
    generationConfig: Property.Json({
      displayName: 'Generation Config',
      description: 'Optional Interactions API generation_config fields such as {"thinking_level":"high"}.',
      required: false,
    }),
    enableGoogleSearch: Property.Checkbox({
      displayName: 'Enable Google Search Grounding',
      description: 'Allow Gemini image models to use Google Search grounding when supported by the selected model.',
      required: false,
      defaultValue: false,
    }),
    includeImageSearch: Property.Checkbox({
      displayName: 'Include Image Search',
      description: 'Include Google Image Search grounding when Google Search grounding is enabled and the model supports it.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { model, prompt, imageUrl, imageMimeType, referenceImages, responseFormat, generationConfig, enableGoogleSearch, includeImageSearch } = context.propsValue as unknown as {
      model: string
      prompt: string
      imageUrl?: string
      imageMimeType?: string
      referenceImages?: unknown
      responseFormat?: unknown
      generationConfig?: unknown
      enableGoogleSearch?: boolean
      includeImageSearch?: boolean
    }
    const input: Record<string, unknown>[] = [{ type: 'text', text: prompt }]
    if (imageUrl) input.push(await imageUrlPart(imageUrl, imageMimeType))
    input.push(...await imagePartsFromReferences(referenceImages))

    return geminiInteractionRequest(secretTextValue(context.auth, 'Gemini API key'), compactObject({
      model,
      input,
      response_format: imageResponseFormat(responseFormat),
      generation_config: imageGenerationConfig(generationConfig),
      tools: googleSearchTool(enableGoogleSearch, includeImageSearch),
    }))
  },
})

const generateVideoAction = createAction({
  name: 'generate_video',
  displayName: 'Generate Video',
  description: 'Start a Gemini Veo long-running video generation operation. Poll the returned operation name to retrieve generated video URIs.',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('google', 'video', {
      required: true,
      description: 'Gemini/Veo video model. Options refresh from provider APIs or the cached online model catalog when available.',
    }),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    imageUrl: Property.ShortText({ displayName: 'Image URL', description: 'Optional inline base64 data URL for image-to-video; external URLs are unavailable.', required: false }),
    imageFileUri: Property.ShortText({ displayName: 'Image Gemini File URI', description: 'Optional Gemini File URI from Upload File for image-to-video.', required: false }),
    imageMimeType: Property.ShortText({ displayName: 'Image MIME Type', required: false }),
    lastFrameUrl: Property.ShortText({ displayName: 'Last Frame URL', description: 'Optional inline base64 data URL for interpolation/extension flows; external URLs are unavailable.', required: false }),
    lastFrameFileUri: Property.ShortText({ displayName: 'Last Frame Gemini File URI', required: false }),
    lastFrameMimeType: Property.ShortText({ displayName: 'Last Frame MIME Type', required: false }),
    videoUrl: Property.ShortText({ displayName: 'Video URL', description: 'Optional inline base64 data URL for supported Veo extension flows; external URLs are unavailable.', required: false }),
    videoFileUri: Property.ShortText({ displayName: 'Video Gemini File URI', description: 'Optional Gemini File URI for supported Veo extension flows.', required: false }),
    videoMimeType: Property.ShortText({ displayName: 'Video MIME Type', required: false, defaultValue: 'video/mp4' }),
    referenceImages: Property.Json({
      displayName: 'Reference Images',
      description: 'Optional JSON array of URLs or objects like {"url":"https://...","mimeType":"image/png","referenceType":"asset"}. Veo 3.1 supports up to three.',
      required: false,
    }),
    aspectRatio: Property.StaticDropdown({
      displayName: 'Aspect Ratio',
      required: false,
      options: { options: [{ label: '16:9', value: '16:9' }, { label: '9:16', value: '9:16' }] },
    }),
    durationSeconds: Property.StaticDropdown({
      displayName: 'Duration Seconds',
      required: false,
      options: { options: [{ label: '4', value: '4' }, { label: '6', value: '6' }, { label: '8', value: '8' }] },
    }),
    personGeneration: Property.ShortText({ displayName: 'Person Generation', description: 'Optional provider value such as allow_adult or dont_allow. Use current Gemini docs/model support.', required: false }),
    resolution: Property.StaticDropdown({
      displayName: 'Resolution',
      required: false,
      options: { options: [{ label: '720p', value: '720p' }, { label: '1080p', value: '1080p' }, { label: '4k', value: '4k' }] },
    }),
    parameters: Property.Json({ displayName: 'Additional Parameters', description: 'Optional extra Veo parameters from current Gemini docs.', required: false }),
    instanceFields: Property.Json({ displayName: 'Additional Instance Fields', description: 'Optional extra fields merged into the first request instance.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const image = await mediaObjectFromProps(props.imageUrl as string | undefined, props.imageFileUri as string | undefined, props.imageMimeType as string | undefined, 'image/png')
    const lastFrame = await mediaObjectFromProps(props.lastFrameUrl as string | undefined, props.lastFrameFileUri as string | undefined, props.lastFrameMimeType as string | undefined, 'image/png')
    const video = await mediaObjectFromProps(props.videoUrl as string | undefined, props.videoFileUri as string | undefined, props.videoMimeType as string | undefined, 'video/mp4')
    const instance = compactObject({
      prompt: props.prompt,
      image,
      lastFrame,
      video,
      referenceImages: await referenceImagesFromProps(props.referenceImages),
      ...safeJsonObject(props.instanceFields, 'Additional Instance Fields'),
    })
    const parameters = compactObject({
      aspectRatio: props.aspectRatio,
      durationSeconds: props.durationSeconds,
      personGeneration: props.personGeneration,
      resolution: props.resolution,
      ...safeJsonObject(props.parameters, 'Additional Parameters'),
    })
    return geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), `/models/${modelPathId(props.model)}:predictLongRunning`, 'POST', compactObject({
      instances: [instance],
      parameters,
    }))
  },
})

const getVideoOperationAction = createAction({
  name: 'get_video_operation',
  displayName: 'Get Video Operation',
  description: 'Get the current status/result for a Gemini Veo long-running operation.',
  requireAuth: true,
  props: {
    operationName: Property.ShortText({ displayName: 'Operation Name', description: 'Operation name returned by Generate Video, for example operations/abc123.', required: true }),
  },
  async run(context) {
    const { operationName } = context.propsValue as { operationName: string }
    const operation = await geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), operationPath(operationName))
    return {
      operation,
      generatedVideoUris: generatedVideoUris(operation),
    }
  },
})

const downloadGeneratedVideoAction = createAction({
  name: 'download_generated_video',
  displayName: 'Download Generated Video',
  description: 'Download a generated Gemini video URI and return base64/data URI output. Generated videos are short-lived in Gemini storage.',
  requireAuth: true,
  props: {
    videoUri: Property.ShortText({ displayName: 'Video URI', description: 'URI from response.generateVideoResponse.generatedSamples[].video.uri.', required: true }),
  },
  async run(context) {
    const { videoUri } = context.propsValue as { videoUri: string }
    return geminiDownload(secretTextValue(context.auth, 'Gemini API key'), videoUri)
  },
})

const uploadFileAction = createAction({
  name: 'upload_file',
  displayName: 'Upload File',
  description: 'Upload a file to the Gemini Files API for model inputs such as Veo image/video references.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', description: 'Inline data URL, base64 payload, Blob, or inline file object. External URLs are unavailable.', required: true }),
    displayName: Property.ShortText({ displayName: 'Display Name', required: false }),
    mimeType: Property.ShortText({ displayName: 'MIME Type Override', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const resolved = await resolveFileInput(await safeGeminiFileInput(props.file), { defaultFilename: 'gemini-file', defaultMimeType: typeof props.mimeType === 'string' ? props.mimeType : 'application/octet-stream' })
    const mimeType = typeof props.mimeType === 'string' && props.mimeType ? props.mimeType : resolved.mimeType
    const start = await fetch(`${UPLOAD_BASE_URL}/files?key=${encodeURIComponent(secretTextValue(context.auth, 'Gemini API key'))}`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(resolved.bytes.byteLength),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: props.displayName || resolved.filename } }),
    })
    if (!start.ok) throw new Error(`Gemini file upload start error (${start.status})`)
    const uploadUrl = start.headers.get('x-goog-upload-url')
    if (!uploadUrl) throw new Error('Gemini upload start response did not include x-goog-upload-url.')
    const upload = await fetch(googleUrl(uploadUrl, 'Upload URL'), {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
      },
      body: resolved.bytes,
    })
    const text = await upload.text()
    const parsed = text ? JSON.parse(text) : null
    if (!upload.ok) throw new Error(`Gemini file upload error (${upload.status}): ${text}`)
    return parsed
  },
})

const listFilesAction = createAction({
  name: 'list_files',
  displayName: 'List Files',
  description: 'List files uploaded to the Gemini Files API.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const query = new URLSearchParams()
    if (props.pageSize) query.set('pageSize', String(props.pageSize))
    if (props.pageToken) query.set('pageToken', String(props.pageToken))
    return geminiRequest(secretTextValue(context.auth, 'Gemini API key'), `/files${query.toString() ? `?${query}` : ''}`)
  },
})

const getFileAction = createAction({
  name: 'get_file',
  displayName: 'Get File',
  description: 'Get Gemini Files API metadata by name, for example files/abc123.',
  requireAuth: true,
  props: { fileName: Property.ShortText({ displayName: 'File Name', required: true }) },
  async run(context) {
    const { fileName } = context.propsValue as { fileName: string }
    return geminiRequest(secretTextValue(context.auth, 'Gemini API key'), `/${fileName.replace(/^\/+/, '')}`)
  },
})

const deleteFileAction = createAction({
  name: 'delete_file',
  displayName: 'Delete File',
  description: 'Delete a Gemini Files API file.',
  requireAuth: true,
  props: {
    fileName: Property.ShortText({ displayName: 'File Name', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the file name.', required: true }),
  },
  async run(context) {
    const { fileName, confirmation } = context.propsValue as { fileName: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${fileName}`)
    return geminiRequest(secretTextValue(context.auth, 'Gemini API key'), `/${fileName.replace(/^\/+/, '')}`, 'DELETE')
  },
})

const countTokensAction = createAction({
  name: 'count_tokens',
  displayName: 'Count Tokens',
  description: 'Count the number of tokens in the given text',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('google', 'language', {
      description: 'The Gemini model to use for token counting. Options refresh from provider APIs or the cached online model catalog when available.',
    }),
    text: Property.LongText({
      displayName: 'Text',
      description: 'The text to count tokens for',
      required: true,
    }),
  },
  async run(context) {
    const { model, text } = context.propsValue as unknown as { model: string; text: string }
    return geminiRequest(secretTextValue(context.auth, 'Gemini API key'), `/models/${model}:countTokens`, 'POST', {
      contents: [{ parts: [{ text }] }],
    })
  },
})

const listModelsAction = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'List all available Gemini models',
  requireAuth: true,
  props: {},
  async run(context) {
    return geminiRequest(secretTextValue(context.auth, 'Gemini API key'), '/models')
  },
})

const createWebhookAction = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Gemini webhook subscription. The returned new_signing_secret must be stored securely for inbound signature verification.',
  requireAuth: true,
  props: {
    targetUri: Property.ShortText({ displayName: 'Target URI', required: true }),
    subscribedEvents: Property.StaticMultiSelectDropdown({
      displayName: 'Subscribed Events',
      required: true,
      options: { options: [{ label: 'Video Generated', value: 'video.generated' }] },
    }),
    body: Property.Json({ displayName: 'Additional Body Fields', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), '/webhooks', 'POST', compactObject({
      target_uri: props.targetUri,
      subscribed_events: props.subscribedEvents,
      ...safeJsonObject(props.body, 'Additional Body Fields'),
    }))
  },
})

const listWebhooksAction = createAction({
  name: 'list_webhooks',
  displayName: 'List Webhooks',
  description: 'List Gemini webhook subscriptions.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const query = new URLSearchParams()
    if (props.pageSize) query.set('pageSize', String(props.pageSize))
    if (props.pageToken) query.set('pageToken', String(props.pageToken))
    return geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), `/webhooks${query.toString() ? `?${query}` : ''}`)
  },
})

const getWebhookAction = createAction({
  name: 'get_webhook',
  displayName: 'Get Webhook',
  description: 'Get a Gemini webhook subscription by ID.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    const { webhookId } = context.propsValue as { webhookId: string }
    return geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), `/webhooks/${encodeURIComponent(webhookId)}`)
  },
})

const updateWebhookAction = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update a Gemini webhook subscription.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    body: Property.Json({ displayName: 'Update Body', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), `/webhooks/${encodeURIComponent(String(props.webhookId))}`, 'PATCH', safeJsonObject(props.body, 'Update Body'))
  },
})

const deleteWebhookAction = createAction({
  name: 'delete_webhook',
  displayName: 'Delete Webhook',
  description: 'Delete a Gemini webhook subscription.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirmation: Property.ShortText({ displayName: 'Confirmation', description: 'Type DELETE followed by the webhook ID.', required: true }),
  },
  async run(context) {
    const { webhookId, confirmation } = context.propsValue as { webhookId: string; confirmation?: string }
    requireConfirmation(confirmation, `DELETE ${webhookId}`)
    return geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), `/webhooks/${encodeURIComponent(webhookId)}`, 'DELETE')
  },
})

const pingWebhookAction = createAction({
  name: 'ping_webhook',
  displayName: 'Ping Webhook',
  description: 'Send a test ping to a Gemini webhook subscription.',
  requireAuth: true,
  props: { webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }) },
  async run(context) {
    const { webhookId } = context.propsValue as { webhookId: string }
    return geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), `/webhooks/${encodeURIComponent(webhookId)}:ping`, 'POST', {})
  },
})

const rotateWebhookSigningSecretAction = createAction({
  name: 'rotate_webhook_signing_secret',
  displayName: 'Rotate Webhook Signing Secret',
  description: 'Generate a new Gemini webhook signing secret. Choose immediate revocation only when receivers are already updated.',
  requireAuth: true,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    revocationBehavior: Property.StaticDropdown({
      displayName: 'Revocation Behavior',
      required: false,
      defaultValue: 'revoke_previous_secrets_after_h24',
      options: {
        options: [
          { label: 'Revoke Previous Secrets After 24h', value: 'revoke_previous_secrets_after_h24' },
          { label: 'Revoke Previous Secrets Immediately', value: 'revoke_previous_secrets_immediately' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), `/webhooks/${encodeURIComponent(String(props.webhookId))}:rotateSigningSecret`, 'POST', compactObject({
      revocation_behavior: props.revocationBehavior,
    }))
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Gemini API',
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
    path: Property.ShortText({
      displayName: 'Path',
      description: 'API path (e.g., /models/gemini-2.0-flash:generateContent)',
      required: true,
    }),
    body: Property.Json({
      displayName: 'Body',
      description: 'Request body (JSON)',
      required: false,
    }),
    confirmMutation: Property.Checkbox({
      displayName: 'Confirm Mutation',
      description: 'Required for POST, PUT, PATCH, and DELETE custom API calls.',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const { method, path, body, confirmMutation } = context.propsValue as unknown as {
      method: string; path: string; body?: Record<string, unknown>; confirmMutation?: boolean
    }
    if (method !== 'GET' && confirmMutation !== true) throw new Error('Confirm Mutation must be checked for non-GET custom Gemini API calls.')
    return geminiRequest(secretTextValue(context.auth, 'Gemini API key'), path, method, body ?? undefined)
  },
})

function videoOperationTrigger(name: string, displayName: string, description: string, mode: 'completed' | 'failed') {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      operationName: Property.ShortText({ displayName: 'Operation Name', required: true }),
    },
    sampleData: {
      name: 'operations/example',
      done: true,
      response: mode === 'completed' ? { generateVideoResponse: { generatedSamples: [{ video: { uri: 'https://generativelanguage.googleapis.com/v1beta/files/example' } }] } } : undefined,
      error: mode === 'failed' ? { code: 13, message: 'Generation failed' } : undefined,
    },
    async onEnable(context) {
      const { operationName } = context.propsValue as { operationName: string }
      const operation = await geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), operationPath(operationName))
      await context.store.put(`${name}:done:${operationName}`, JSON.stringify({
        done: Boolean((operation as JsonRecord).done),
        failed: operationFailed(operation),
      }))
    },
    async onDisable(context) {
      const { operationName } = context.propsValue as { operationName: string }
      await context.store.delete(`${name}:done:${operationName}`)
    },
    async run(context) {
      const { operationName } = context.propsValue as { operationName: string }
      const operation = await geminiHeaderRequest(secretTextValue(context.auth, 'Gemini API key'), operationPath(operationName))
      const done = Boolean((operation as JsonRecord).done)
      const failed = operationFailed(operation)
      const key = `${name}:done:${operationName}`
      const previousRaw = await context.store.get(key) as string | null
      const previous = previousRaw ? JSON.parse(previousRaw) as { done?: boolean; failed?: boolean } : {}
      await context.store.put(key, JSON.stringify({ done, failed }))
      if (mode === 'failed') return failed && !previous.failed ? [operation] : []
      return done && !failed && !previous.done ? [{ operation, generatedVideoUris: generatedVideoUris(operation) }] : []
    },
  })
}

const videoGenerationCompleted = videoOperationTrigger(
  'video_generation_completed',
  'Video Generation Completed',
  'Triggers when a Gemini Veo long-running operation completes successfully.',
  'completed',
)

const videoGenerationFailed = videoOperationTrigger(
  'video_generation_failed',
  'Video Generation Failed',
  'Triggers when a Gemini Veo long-running operation finishes with an error.',
  'failed',
)

export const googleGemini = createPiece({
  displayName: 'Google Gemini',
  description: 'Google AI models for content generation, embeddings, Nano Banana image generation, Veo video generation, files, webhooks, and token counting',
  logoUrl: 'https://weavz.io/integrations/google-gemini.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Google AI Studio API key',
    required: true,
  }),
  actions: [
    generateContentAction,
    generateEmbeddingAction,
    generateImageAction,
    generateVideoAction,
    getVideoOperationAction,
    downloadGeneratedVideoAction,
    uploadFileAction,
    listFilesAction,
    getFileAction,
    deleteFileAction,
    countTokensAction,
    listModelsAction,
    createWebhookAction,
    listWebhooksAction,
    getWebhookAction,
    updateWebhookAction,
    deleteWebhookAction,
    pingWebhookAction,
    rotateWebhookSigningSecretAction,
    customApiCallAction,
  ],
  triggers: [videoGenerationCompleted, videoGenerationFailed],
})
