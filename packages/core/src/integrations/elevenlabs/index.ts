import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

type JsonObject = Record<string, unknown>
type ElevenLabsMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | 'HEAD'

type ElevenLabsAuthInput =
  | string
  | {
      props?: {
        region?: string
        apiKey?: string
      }
      region?: string
      apiKey?: string
    }

type ElevenLabsAuth = {
  region: string
  apiKey: string
  baseUrl: string
}

type FilesContext = {
  files: { write(params: { fileName: string; data: never }): Promise<string> }
}

const REGION_BASE_URLS: Record<string, string> = {
  default: 'https://api.elevenlabs.io',
  us: 'https://api.us.elevenlabs.io',
  eu: 'https://api.eu.residency.elevenlabs.io',
  in: 'https://api.in.residency.elevenlabs.io',
  sg: 'https://api.sg.residency.elevenlabs.io',
}

const markdownDescription = `
Follow these instructions to get your API Key:
1. Visit your ElevenLabs dashboard.
2. Open your account menu in the bottom-left corner.
3. Press Profile + API Key.
4. Copy the API key.
`

const customApiCallDescription = `
Check [ElevenLabs API reference](https://elevenlabs.io/docs/api-reference/introduction)
for the list of available endpoints.
`

const outputFormats = [
  'mp3_44100_128',
  'mp3_44100_192',
  'mp3_48000_192',
  'mp3_48000_320',
  'wav_44100',
  'wav_48000',
  'pcm_16000',
  'pcm_24000',
  'pcm_44100',
  'pcm_48000',
  'ulaw_8000',
  'alaw_8000',
  'opus_48000_64',
  'opus_48000_128',
  'opus_48000_192',
]

const musicOutputFormats = ['auto', ...outputFormats.filter(format => !format.startsWith('wav_'))]
const outputFormatOptions = outputFormats.map(format => ({ label: format, value: format }))
const musicOutputFormatOptions = musicOutputFormats.map(format => ({ label: format, value: format }))

const voiceSettingsProps = {
  stability: Property.Number({ displayName: 'Stability', description: 'Optional voice setting override, usually 0 to 1.', required: false }),
  similarityBoost: Property.Number({ displayName: 'Similarity Boost', description: 'Optional voice setting override, usually 0 to 1.', required: false }),
  style: Property.Number({ displayName: 'Style', description: 'Optional style exaggeration override, usually 0 to 1.', required: false }),
  speed: Property.Number({ displayName: 'Speed', description: 'Optional speaking speed override. 1 is default.', required: false }),
  useSpeakerBoost: Property.Checkbox({ displayName: 'Use Speaker Boost', required: false }),
}

export const elevenlabsAuth = PieceAuth.CustomAuth({
  displayName: 'ElevenLabs API Key',
  required: true,
  description: markdownDescription,
  props: {
    region: Property.StaticDropdown({
      displayName: 'Region',
      description: 'Select the base API region for this ElevenLabs account.',
      required: true,
      defaultValue: 'default',
      options: {
        placeholder: 'Please select your account region...',
        options: [
          { label: `Global - ${REGION_BASE_URLS.default}`, value: 'default' },
          { label: `US - ${REGION_BASE_URLS.us}`, value: 'us' },
          { label: `EU - ${REGION_BASE_URLS.eu}`, value: 'eu' },
          { label: `India - ${REGION_BASE_URLS.in}`, value: 'in' },
          { label: `Singapore - ${REGION_BASE_URLS.sg}`, value: 'sg' },
        ],
      },
    }),
    apiKey: PieceAuth.SecretText({
      displayName: 'API Key',
      required: true,
    }),
  },
  validate: async ({ auth }) => {
    try {
      await elevenLabsRequest(auth, '/v1/user')
      return { valid: true }
    } catch {
      return {
        valid: false,
        error: 'Invalid API key or region.',
      }
    }
  },
})

function getAuth(auth: unknown): ElevenLabsAuth {
  if (typeof auth === 'string') {
    if (!auth.trim()) throw new Error('ElevenLabs API key is required')
    return { region: 'default', apiKey: auth, baseUrl: REGION_BASE_URLS.default }
  }

  const value = (auth ?? {}) as ElevenLabsAuthInput
  if (!value || typeof value === 'string') throw new Error('ElevenLabs API key is required')

  const props = value.props ?? value
  const region = String(props.region || 'default')
  const apiKey = props.apiKey || Object.values(props).filter(entry => typeof entry === 'string').join('')
  const baseUrl = REGION_BASE_URLS[region]
  if (!baseUrl) throw new Error(`Unsupported ElevenLabs region: ${region}`)
  if (!apiKey) throw new Error('ElevenLabs API key is required')
  return { region, apiKey, baseUrl }
}

function parseJsonValue(value: unknown, fallback: unknown): unknown {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return fallback
  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}

function unwrapDynamicUrl(value: unknown): string {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'url' in value) {
    const url = (value as { url?: unknown }).url
    if (typeof url === 'string') return url
  }
  throw new Error('URL is required')
}

function appendQueryParams(url: URL, params?: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null && item !== '') url.searchParams.append(key, String(item))
      }
      continue
    }
    url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
  }
}

function buildElevenLabsUrl(auth: unknown, resourceUri: string, queryParams?: Record<string, unknown>): string {
  const { baseUrl } = getAuth(auth)
  const base = new URL(baseUrl)
  const url = resourceUri.startsWith('http://') || resourceUri.startsWith('https://')
    ? new URL(resourceUri)
    : new URL(resourceUri.startsWith('/') ? resourceUri : `/${resourceUri}`, base)

  if (url.origin !== base.origin) {
    throw new Error(`ElevenLabs API calls must target ${base.origin}`)
  }
  appendQueryParams(url, queryParams)
  return url.toString()
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

async function fetchWithScopedRedirects(
  initialUrl: string,
  init: RequestInit,
  allowedOrigin: string,
  followRedirects: boolean,
): Promise<Response> {
  let url = new URL(initialUrl)
  let requestInit: RequestInit = { ...init, redirect: 'manual' }

  for (let redirects = 0; redirects <= 5; redirects += 1) {
    const response = await fetch(url.toString(), requestInit)
    if (!followRedirects || !isRedirect(response.status)) return response

    const location = response.headers.get('location')
    if (!location) return response

    const nextUrl = new URL(location, url)
    if (nextUrl.origin !== allowedOrigin) {
      throw new Error(`ElevenLabs redirect left API origin: ${nextUrl.origin}`)
    }

    const method = String(requestInit.method || 'GET').toUpperCase()
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
      const headers = new Headers(requestInit.headers)
      headers.delete('Content-Type')
      requestInit = { ...requestInit, method: 'GET', body: undefined, headers }
    }
    url = nextUrl
  }

  throw new Error('ElevenLabs API redirect limit exceeded')
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  return text
}

async function elevenLabsRequest<T = unknown>(
  auth: unknown,
  resourceUri: string,
  options: {
    method?: string
    queryParams?: Record<string, unknown>
    headers?: Record<string, string>
    body?: BodyInit
    timeoutMs?: number
    followRedirects?: boolean
  } = {},
): Promise<T> {
  const { apiKey, baseUrl } = getAuth(auth)
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...options.headers,
    'xi-api-key': apiKey,
  }

  const controller = options.timeoutMs && options.timeoutMs > 0 ? new AbortController() : undefined
  const timeout = controller ? setTimeout(() => controller.abort(), options.timeoutMs) : undefined
  let response: Response
  try {
    response = await fetchWithScopedRedirects(buildElevenLabsUrl(auth, resourceUri, options.queryParams), {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      signal: controller?.signal,
    }, new URL(baseUrl).origin, Boolean(options.followRedirects))
  } finally {
    if (timeout) clearTimeout(timeout)
  }

  const parsed = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`ElevenLabs API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

async function elevenLabsBinaryRequest(
  auth: unknown,
  resourceUri: string,
  options: {
    method?: string
    queryParams?: Record<string, unknown>
    headers?: Record<string, string>
    body?: BodyInit
    timeoutMs?: number
    followRedirects?: boolean
  } = {},
): Promise<{ response: Response; bytes: Uint8Array }> {
  const { apiKey, baseUrl } = getAuth(auth)
  const headers: Record<string, string> = {
    Accept: 'application/octet-stream',
    ...options.headers,
    'xi-api-key': apiKey,
  }

  const controller = options.timeoutMs && options.timeoutMs > 0 ? new AbortController() : undefined
  const timeout = controller ? setTimeout(() => controller.abort(), options.timeoutMs) : undefined
  let response: Response
  try {
    response = await fetchWithScopedRedirects(buildElevenLabsUrl(auth, resourceUri, options.queryParams), {
      method: options.method ?? 'GET',
      headers,
      body: options.body,
      signal: controller?.signal,
    }, new URL(baseUrl).origin, Boolean(options.followRedirects))
  } finally {
    if (timeout) clearTimeout(timeout)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  return { response, bytes }
}

function disabledOptions(placeholder: string) {
  return { disabled: true, placeholder, options: [] }
}

function getDynamicBodyData(value: unknown): unknown {
  if (value && typeof value === 'object' && 'data' in value) return (value as { data?: unknown }).data
  return value
}

function contentTypeExtension(contentType: string | null): string {
  const normalized = (contentType ?? '').split(';')[0].trim().toLowerCase()
  const extensions: Record<string, string> = {
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/webm': 'webm',
    'audio/opus': 'opus',
    'video/mp4': 'mp4',
    'application/json': 'json',
    'application/pdf': 'pdf',
    'application/zip': 'zip',
    'application/octet-stream': 'bin',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'text/plain': 'txt',
  }
  return extensions[normalized] ?? 'bin'
}

function fileWriteInput(context: { files: { write(params: { fileName: string; data: never }): Promise<string> } }, fileName: string, bytes: Uint8Array) {
  return {
    fileName,
    data: bytes as never,
  }
}

async function makeBody(bodyType: string, body: unknown, headers: Record<string, string>): Promise<BodyInit | undefined> {
  const data = getDynamicBodyData(body)
  if (bodyType === 'none') return undefined
  if (bodyType === 'json') {
    headers['Content-Type'] = headers['Content-Type'] ?? 'application/json'
    return JSON.stringify(parseJsonValue(data, {}))
  }
  if (bodyType === 'raw') {
    return typeof data === 'string' ? data : JSON.stringify(data ?? '')
  }
  if (bodyType === 'form_data') {
    const formData = new FormData()
    const entries = Array.isArray(data) ? data : []
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue
      const field = entry as {
        fieldName?: unknown
        fieldType?: unknown
        textFieldValue?: unknown
        fileFieldValue?: { filename?: string; data?: unknown } | string
      }
      const fieldName = String(field.fieldName || '')
      if (!fieldName) continue
      if (field.fieldType === 'file' && field.fileFieldValue && typeof field.fileFieldValue === 'object') {
        const file = field.fileFieldValue
        const fileName = file.filename || 'upload.bin'
        const fileData = file.data
        if (fileData instanceof Uint8Array) formData.append(fieldName, new Blob([fileData]), fileName)
        else if (fileData instanceof ArrayBuffer) formData.append(fieldName, new Blob([fileData]), fileName)
        else if (typeof fileData === 'string') formData.append(fieldName, new Blob([fileData]), fileName)
      } else if (field.textFieldValue !== undefined && field.textFieldValue !== null) {
        formData.append(fieldName, String(field.textFieldValue))
      }
    }
    return formData
  }
  return undefined
}

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function jsonValue(value: unknown, label: string): unknown {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return undefined
  try {
    return JSON.parse(trimmed)
  } catch {
    throw new Error(`${label} must be valid JSON.`)
  }
}

function jsonObject(value: unknown, label: string): JsonObject {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return {}
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function stringArray(value: unknown, label: string): string[] {
  if (value === undefined || value === null || value === '') return []
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return []
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label).map(item => String(item).trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
}

function cleanObject(value: JsonObject): JsonObject {
  const cleaned: JsonObject = {}
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null || item === '') continue
    if (Array.isArray(item) && item.length === 0) continue
    if (isRecord(item) && Object.keys(item).length === 0) continue
    cleaned[key] = item
  }
  return cleaned
}

function appendFormValue(formData: FormData, field: string, value: unknown): void {
  if (value === undefined || value === null || value === '') return
  if (Array.isArray(value) && value.length === 0) return
  if (isRecord(value) && Object.keys(value).length === 0) return
  formData.append(field, typeof value === 'object' ? JSON.stringify(value) : String(value))
}

async function appendFile(formData: FormData, field: string, file: unknown, filename?: unknown, defaultFilename = 'upload.bin'): Promise<boolean> {
  if (file === undefined || file === null || file === '') return false
  const resolved = await resolveFileInput(file, { defaultFilename })
  const name = typeof filename === 'string' && filename.trim() ? filename.trim() : resolved.filename || defaultFilename
  formData.append(field, new Blob([resolved.bytes], { type: resolved.mimeType }), name)
  return true
}

function outputFormatExtension(outputFormat: unknown, fallback = 'mp3'): string {
  const value = String(outputFormat || '')
  if (value.startsWith('mp3_')) return 'mp3'
  if (value.startsWith('wav_')) return 'wav'
  if (value.startsWith('opus_')) return 'opus'
  if (value.startsWith('pcm_')) return 'pcm'
  if (value.startsWith('ulaw_')) return 'ulaw'
  if (value.startsWith('alaw_')) return 'alaw'
  return fallback
}

async function writeBinaryResult(
  context: FilesContext,
  prefix: string,
  result: { response: Response; bytes: Uint8Array },
  fallbackExtension = 'bin',
): Promise<{ file: string; status: number; contentType: string | null; bytes: number; headers: JsonObject }> {
  const { response, bytes } = result
  const headers = Object.fromEntries(response.headers.entries())
  if (!response.ok) {
    const message = new TextDecoder().decode(bytes)
    throw new Error(`ElevenLabs API error (${response.status}): ${message}`)
  }
  const contentType = response.headers.get('content-type')
  const extension = contentTypeExtension(contentType) || fallbackExtension
  const file = await context.files.write(fileWriteInput(context, `${prefix}.${extension}`, bytes))
  return { file, status: response.status, contentType, bytes: bytes.length, headers }
}

async function writeBinaryOrParseJson(context: FilesContext, prefix: string, result: { response: Response; bytes: Uint8Array }, fallbackExtension = 'bin'): Promise<unknown> {
  const contentType = result.response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    const parsed = parseJsonValue(new TextDecoder().decode(result.bytes), null)
    if (!result.response.ok) {
      throw new Error(`ElevenLabs API error (${result.response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
    }
    return parsed
  }
  return writeBinaryResult(context, prefix, result, fallbackExtension)
}

async function writeBase64File(context: FilesContext, base64: unknown, filename: string): Promise<string | undefined> {
  if (typeof base64 !== 'string' || !base64.trim()) return undefined
  const resolved = await resolveFileInput(base64, { defaultFilename: filename })
  return context.files.write(fileWriteInput(context, filename, resolved.bytes))
}

function speechVoiceSettings(props: JsonObject): JsonObject {
  return cleanObject({
    stability: props.stability,
    similarity_boost: props.similarityBoost,
    style: props.style,
    speed: props.speed,
    use_speaker_boost: props.useSpeakerBoost,
  })
}

function commonSpeechQuery(props: JsonObject): JsonObject {
  return cleanObject({
    output_format: props.outputFormat,
    enable_logging: props.enableLogging,
    optimize_streaming_latency: props.optimizeStreamingLatency,
  })
}

function speechBody(props: JsonObject): JsonObject {
  return cleanObject({
    text: props.text,
    model_id: props.model || props.modelId,
    language_code: props.languageCode,
    voice_settings: speechVoiceSettings(props),
    pronunciation_dictionary_locators: jsonValue(props.pronunciationDictionaryLocators, 'Pronunciation Dictionary Locators'),
    seed: props.seed,
    previous_text: props.previousText,
    next_text: props.nextText,
    previous_request_ids: stringArray(props.previousRequestIds, 'Previous Request IDs'),
    next_request_ids: stringArray(props.nextRequestIds, 'Next Request IDs'),
    apply_text_normalization: props.applyTextNormalization,
  })
}

function requireConfirmation(props: JsonObject, label: string): void {
  if (!props.confirmDelete && !props.confirmAction) throw new Error(`Set the confirmation checkbox to ${label}.`)
}

function statusOf(value: unknown): string {
  if (!isRecord(value)) return ''
  return String(value.status ?? value.dubbing_status ?? value.state ?? '').trim()
}

function responseArray(value: unknown, keys: string[]): JsonObject[] {
  if (Array.isArray(value)) return value.filter(isRecord)
  if (!isRecord(value)) return []
  for (const key of keys) {
    const candidate = value[key]
    if (Array.isArray(candidate)) return candidate.filter(isRecord)
  }
  return []
}

function stableId(value: JsonObject, keys: string[]): string {
  for (const key of keys) {
    const candidate = value[key]
    if (candidate !== undefined && candidate !== null && candidate !== '') return String(candidate)
  }
  return JSON.stringify(value)
}

function modelDropdown(displayName = 'Model', required = false) {
  return Property.Dropdown({
    auth: elevenlabsAuth,
    displayName,
    required,
    refreshers: [],
    refreshOnSearch: false,
    options: async ({ auth }) => {
      if (!auth) return disabledOptions('Enter your API key first')
      try {
        const models = await elevenLabsRequest<Array<{ name?: string; model_id?: string; modelId?: string }>>(auth, '/v1/models')
        return {
          disabled: false,
          placeholder: 'Default model',
          options: models
            .map(model => {
              const value = model.model_id || model.modelId
              if (!value) return null
              return { label: `${model.name || value} (${value})`, value }
            })
            .filter((option): option is { label: string; value: string } => option !== null),
        }
      } catch {
        return disabledOptions("Couldn't load models, check your API key.")
      }
    },
  })
}

function voiceDropdown(displayName = 'Voice', required = true) {
  return Property.Dropdown({
    auth: elevenlabsAuth,
    displayName,
    required,
    refreshers: [],
    refreshOnSearch: false,
    options: async ({ auth }) => {
      if (!auth) return disabledOptions('Enter your API key first')
      try {
        const response = await elevenLabsRequest<{ voices?: Array<{ name?: string; voice_id?: string; voiceId?: string; category?: string }> }>(auth, '/v2/voices', {
          queryParams: { page_size: 100, include_total_count: false },
        })
        return {
          disabled: false,
          options: (response.voices ?? [])
            .map(voice => {
              const value = voice.voice_id || voice.voiceId
              if (!value) return null
              const suffix = voice.category ? ` (${voice.category})` : ''
              return { label: `${voice.name || value}${suffix}`, value }
            })
            .filter((option): option is { label: string; value: string } => option !== null),
        }
      } catch {
        return disabledOptions("Couldn't load voices, check your API key.")
      }
    },
  })
}

function jsonAction(params: {
  name: string
  displayName: string
  description: string
  method?: ElevenLabsMethod
  props?: Record<string, any>
  path: string | ((props: JsonObject) => string)
  query?: (props: JsonObject) => JsonObject
  body?: (props: JsonObject) => JsonObject
}) {
  return createAction({
    name: params.name,
    displayName: params.displayName,
    description: params.description,
    auth: elevenlabsAuth,
    requireAuth: true,
    props: params.props ?? {},
    async run(context) {
      const props = context.propsValue as JsonObject
      const body = params.body ? cleanObject(params.body(props)) : undefined
      const path = typeof params.path === 'function' ? params.path(props) : params.path
      return elevenLabsRequest(context.auth, path, {
        method: params.method ?? 'GET',
        queryParams: params.query ? cleanObject(params.query(props)) : undefined,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
    },
  })
}

const textToSpeech = createAction({
  description: 'Convert text to speech using Elevenlabs',
  displayName: 'Text to Speech',
  name: 'elevenlabs-text-to-speech',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    model: Property.Dropdown({
      auth: elevenlabsAuth,
      displayName: 'Model',
      required: false,
      refreshers: [],
      refreshOnSearch: false,
      options: async ({ auth }) => {
        if (!auth) return disabledOptions('Enter your API key first')
        try {
          const models = await elevenLabsRequest<Array<{ name?: string; model_id?: string; modelId?: string }>>(auth, '/v1/models')
          return {
            disabled: false,
            placeholder: 'Default model',
            options: models
              .map(model => {
                const value = model.model_id || model.modelId
                if (!value) return null
                return { label: `${model.name || value} (${value})`, value }
              })
              .filter((option): option is { label: string; value: string } => option !== null),
          }
        } catch {
          return disabledOptions("Couldn't load models, check your API key.")
        }
      },
    }),
    voice: Property.Dropdown({
      auth: elevenlabsAuth,
      displayName: 'Voice',
      required: true,
      description: 'Select the voice for the text to speech',
      refreshers: [],
      refreshOnSearch: false,
      options: async ({ auth }) => {
        if (!auth) return disabledOptions('Enter your API key first')
        try {
          const response = await elevenLabsRequest<{ voices?: Array<{ name?: string; voice_id?: string; voiceId?: string }> }>(auth, '/v1/voices')
          return {
            disabled: false,
            options: (response.voices ?? [])
              .map(voice => {
                const value = voice.voice_id || voice.voiceId
                if (!value) return null
                return { label: voice.name || value, value }
              })
              .filter((option): option is { label: string; value: string } => option !== null),
          }
        } catch {
          return disabledOptions("Couldn't load voices, check your API key.")
        }
      },
    }),
    text: Property.LongText({
      displayName: 'Text',
      required: true,
      description: 'The text to convert to speech',
    }),
    outputFormat: Property.StaticDropdown({ displayName: 'Output Format', required: false, defaultValue: 'mp3_44100_128', options: { options: outputFormatOptions } }),
    languageCode: Property.ShortText({ displayName: 'Language Code', description: 'Optional ISO 639-1 language code for models that support explicit language selection.', required: false }),
    ...voiceSettingsProps,
    seed: Property.Number({ displayName: 'Seed', required: false }),
    pronunciationDictionaryLocators: Property.Json({ displayName: 'Pronunciation Dictionary Locators', description: 'Optional JSON array of pronunciation dictionary locators.', required: false }),
    enableLogging: Property.Checkbox({ displayName: 'Enable Logging', required: false, defaultValue: true }),
  },
  async run(context) {
    const propsValue = context.propsValue as JsonObject
    const outputFormat = propsValue.outputFormat || 'mp3_44100_128'
    const body = JSON.stringify(speechBody(propsValue))
    const { response, bytes } = await elevenLabsBinaryRequest(context.auth, `/v1/text-to-speech/${encodeURIComponent(String(propsValue.voice))}`, {
      method: 'POST',
      queryParams: commonSpeechQuery({ ...propsValue, outputFormat }),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body,
      followRedirects: true,
    })
    if (!response.ok) {
      const message = new TextDecoder().decode(bytes)
      throw new Error(`ElevenLabs API error (${response.status}): ${message}`)
    }
    return context.files.write(fileWriteInput(context, `audio.${outputFormatExtension(outputFormat)}`, bytes))
  },
})

const listModels = jsonAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'List currently available ElevenLabs models from the live API.',
  path: '/v1/models',
})

const listVoices = jsonAction({
  name: 'list_voices',
  displayName: 'List Voices',
  description: 'List voices with search, filtering, and pagination.',
  path: '/v2/voices',
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', description: 'Maximum 100.', required: false, defaultValue: 10 }),
    nextPageToken: Property.ShortText({ displayName: 'Next Page Token', required: false }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    sort: Property.StaticDropdown({ displayName: 'Sort', required: false, options: { options: [{ label: 'Created At', value: 'created_at_unix' }, { label: 'Name', value: 'name' }] } }),
    sortDirection: Property.StaticDropdown({ displayName: 'Sort Direction', required: false, options: { options: [{ label: 'Ascending', value: 'asc' }, { label: 'Descending', value: 'desc' }] } }),
    voiceType: Property.ShortText({ displayName: 'Voice Type', description: 'Examples: personal, community, default, workspace, saved.', required: false }),
    category: Property.ShortText({ displayName: 'Category', description: 'Examples: premade, cloned, generated, professional.', required: false }),
    collectionId: Property.ShortText({ displayName: 'Collection ID', required: false }),
    includeTotalCount: Property.Checkbox({ displayName: 'Include Total Count', required: false, defaultValue: false }),
    voiceIds: Property.Array({ displayName: 'Voice IDs', required: false }),
  },
  query: props => ({
    page_size: props.pageSize,
    next_page_token: props.nextPageToken,
    search: props.search,
    sort: props.sort,
    sort_direction: props.sortDirection,
    voice_type: props.voiceType,
    category: props.category,
    collection_id: props.collectionId,
    include_total_count: props.includeTotalCount,
    voice_ids: stringArray(props.voiceIds, 'Voice IDs'),
  }),
})

const getVoice = jsonAction({
  name: 'get_voice',
  displayName: 'Get Voice',
  description: 'Get metadata for a specific ElevenLabs voice.',
  path: props => `/v1/voices/${encodeURIComponent(String(props.voiceId))}`,
  props: { voiceId: voiceDropdown('Voice', true) },
})

const createVoiceClone = createAction({
  name: 'create_voice_clone',
  displayName: 'Create Voice Clone',
  description: 'Create an instant voice clone from one or more audio samples.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    file1: Property.File({ displayName: 'Sample File 1', required: true }),
    file2: Property.File({ displayName: 'Sample File 2', required: false }),
    file3: Property.File({ displayName: 'Sample File 3', required: false }),
    file4: Property.File({ displayName: 'Sample File 4', required: false }),
    file5: Property.File({ displayName: 'Sample File 5', required: false }),
    removeBackgroundNoise: Property.Checkbox({ displayName: 'Remove Background Noise', required: false, defaultValue: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    labels: Property.Json({ displayName: 'Labels', description: 'Optional labels JSON object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    appendFormValue(form, 'name', props.name)
    appendFormValue(form, 'remove_background_noise', props.removeBackgroundNoise)
    appendFormValue(form, 'description', props.description)
    appendFormValue(form, 'labels', jsonObject(props.labels, 'Labels'))
    for (const field of ['file1', 'file2', 'file3', 'file4', 'file5']) {
      await appendFile(form, 'files', props[field], undefined, `${field}.mp3`)
    }
    return elevenLabsRequest(context.auth, '/v1/voices/add', { method: 'POST', body: form })
  },
})

const editVoice = createAction({
  name: 'edit_voice',
  displayName: 'Edit Voice',
  description: 'Edit a cloned voice and optionally add new audio samples.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    voiceId: voiceDropdown('Voice', true),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    file1: Property.File({ displayName: 'Sample File 1', required: false }),
    file2: Property.File({ displayName: 'Sample File 2', required: false }),
    file3: Property.File({ displayName: 'Sample File 3', required: false }),
    removeBackgroundNoise: Property.Checkbox({ displayName: 'Remove Background Noise', required: false, defaultValue: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    labels: Property.Json({ displayName: 'Labels', description: 'Optional labels JSON object.', required: false }),
    syncModeration: Property.Checkbox({ displayName: 'Run Synchronous Moderation', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    appendFormValue(form, 'name', props.name)
    appendFormValue(form, 'remove_background_noise', props.removeBackgroundNoise)
    appendFormValue(form, 'description', props.description)
    appendFormValue(form, 'labels', jsonObject(props.labels, 'Labels'))
    appendFormValue(form, 'sync_moderation', props.syncModeration)
    for (const field of ['file1', 'file2', 'file3']) {
      await appendFile(form, 'files', props[field], undefined, `${field}.mp3`)
    }
    return elevenLabsRequest(context.auth, `/v1/voices/${encodeURIComponent(String(props.voiceId))}/edit`, { method: 'POST', body: form })
  },
})

const deleteVoice = jsonAction({
  name: 'delete_voice',
  displayName: 'Delete Voice',
  description: 'Delete a cloned voice by ID.',
  method: 'DELETE',
  path: props => {
    requireConfirmation(props, 'delete this voice')
    return `/v1/voices/${encodeURIComponent(String(props.voiceId))}`
  },
  props: {
    voiceId: voiceDropdown('Voice', true),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
})

const getVoiceSettings = jsonAction({
  name: 'get_voice_settings',
  displayName: 'Get Voice Settings',
  description: 'Get stored generation settings for a voice.',
  path: props => `/v1/voices/${encodeURIComponent(String(props.voiceId))}/settings`,
  props: { voiceId: voiceDropdown('Voice', true) },
})

const updateVoiceSettings = jsonAction({
  name: 'update_voice_settings',
  displayName: 'Update Voice Settings',
  description: 'Update stored voice settings.',
  method: 'POST',
  path: props => `/v1/voices/${encodeURIComponent(String(props.voiceId))}/settings/edit`,
  props: { voiceId: voiceDropdown('Voice', true), ...voiceSettingsProps },
  body: props => speechVoiceSettings(props),
})

const textToSpeechWithTimestamps = createAction({
  name: 'text_to_speech_with_timestamps',
  displayName: 'Text To Speech With Timestamps',
  description: 'Generate speech plus character-level timing and save the returned base64 audio.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    voice: voiceDropdown('Voice', true),
    model: modelDropdown(),
    text: Property.LongText({ displayName: 'Text', required: true }),
    outputFormat: Property.StaticDropdown({ displayName: 'Output Format', required: false, defaultValue: 'mp3_44100_128', options: { options: outputFormatOptions } }),
    languageCode: Property.ShortText({ displayName: 'Language Code', required: false }),
    ...voiceSettingsProps,
    seed: Property.Number({ displayName: 'Seed', required: false }),
    previousText: Property.LongText({ displayName: 'Previous Text', required: false }),
    nextText: Property.LongText({ displayName: 'Next Text', required: false }),
    previousRequestIds: Property.Array({ displayName: 'Previous Request IDs', required: false }),
    nextRequestIds: Property.Array({ displayName: 'Next Request IDs', required: false }),
    pronunciationDictionaryLocators: Property.Json({ displayName: 'Pronunciation Dictionary Locators', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const outputFormat = props.outputFormat || 'mp3_44100_128'
    const response = await elevenLabsRequest<JsonObject>(context.auth, `/v1/text-to-speech/${encodeURIComponent(String(props.voice))}/with-timestamps`, {
      method: 'POST',
      queryParams: commonSpeechQuery({ ...props, outputFormat }),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(speechBody(props)),
    })
    const audioFile = await writeBase64File(context, response.audio_base64, `elevenlabs-speech-with-timestamps.${outputFormatExtension(outputFormat)}`)
    return { ...response, audioFile }
  },
})

const speechToSpeech = createAction({
  name: 'speech_to_speech',
  displayName: 'Speech To Speech',
  description: 'Transform uploaded speech or audio into another ElevenLabs voice.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    voiceId: voiceDropdown('Target Voice', true),
    audio: Property.File({ displayName: 'Audio File', required: true }),
    model: modelDropdown(),
    outputFormat: Property.StaticDropdown({ displayName: 'Output Format', required: false, defaultValue: 'mp3_44100_128', options: { options: outputFormatOptions } }),
    ...voiceSettingsProps,
    seed: Property.Number({ displayName: 'Seed', required: false }),
    removeBackgroundNoise: Property.Checkbox({ displayName: 'Remove Background Noise', required: false, defaultValue: false }),
    fileFormat: Property.StaticDropdown({ displayName: 'Input File Format', required: false, defaultValue: 'other', options: { options: [{ label: 'Other', value: 'other' }, { label: 'PCM S16LE 16kHz', value: 'pcm_s16le_16' }] } }),
    enableLogging: Property.Checkbox({ displayName: 'Enable Logging', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const outputFormat = props.outputFormat || 'mp3_44100_128'
    const form = new FormData()
    await appendFile(form, 'audio', props.audio, undefined, 'audio.mp3')
    appendFormValue(form, 'model_id', props.model)
    appendFormValue(form, 'voice_settings', speechVoiceSettings(props))
    appendFormValue(form, 'seed', props.seed)
    appendFormValue(form, 'remove_background_noise', props.removeBackgroundNoise)
    appendFormValue(form, 'file_format', props.fileFormat)
    const result = await elevenLabsBinaryRequest(context.auth, `/v1/speech-to-speech/${encodeURIComponent(String(props.voiceId))}`, {
      method: 'POST',
      queryParams: commonSpeechQuery({ ...props, outputFormat }),
      body: form,
      followRedirects: true,
    })
    return writeBinaryResult(context, 'elevenlabs-speech-to-speech', result, outputFormatExtension(outputFormat))
  },
})

const createTranscript = createAction({
  name: 'create_transcript',
  displayName: 'Create Transcript',
  description: 'Transcribe an audio or video file synchronously, or send the result to an ElevenLabs workspace webhook.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Audio or Video File', required: false }),
    sourceUrl: Property.ShortText({ displayName: 'Source URL', description: 'Use instead of a file for remote audio or video.', required: false }),
    modelId: Property.StaticDropdown({ displayName: 'Model', required: true, defaultValue: 'scribe_v2', options: { options: [{ label: 'Scribe v2', value: 'scribe_v2' }, { label: 'Scribe v1', value: 'scribe_v1' }] } }),
    languageCode: Property.ShortText({ displayName: 'Language Code', required: false }),
    tagAudioEvents: Property.Checkbox({ displayName: 'Tag Audio Events', required: false, defaultValue: true }),
    numSpeakers: Property.Number({ displayName: 'Number Of Speakers', required: false }),
    timestampsGranularity: Property.StaticDropdown({ displayName: 'Timestamps Granularity', required: false, defaultValue: 'word', options: { options: [{ label: 'None', value: 'none' }, { label: 'Word', value: 'word' }, { label: 'Character', value: 'character' }] } }),
    diarize: Property.Checkbox({ displayName: 'Diarize', required: false, defaultValue: false }),
    additionalFormats: Property.Json({ displayName: 'Additional Formats', description: 'Optional JSON array of additional export format options.', required: false }),
    webhook: Property.Checkbox({ displayName: 'Use Webhook', description: 'When true, ElevenLabs returns an async request ID and sends the transcript to a configured workspace webhook.', required: false, defaultValue: false }),
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: false }),
    webhookMetadata: Property.Json({ displayName: 'Webhook Metadata', required: false }),
    keyterms: Property.Array({ displayName: 'Keyterms', required: false }),
    enableLogging: Property.Checkbox({ displayName: 'Enable Logging', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    if (!props.file && !props.sourceUrl) throw new Error('Provide either a file or a source URL.')
    const form = new FormData()
    await appendFile(form, 'file', props.file, undefined, 'transcript-input')
    appendFormValue(form, 'source_url', props.sourceUrl)
    appendFormValue(form, 'model_id', props.modelId)
    appendFormValue(form, 'language_code', props.languageCode)
    appendFormValue(form, 'tag_audio_events', props.tagAudioEvents)
    appendFormValue(form, 'num_speakers', props.numSpeakers)
    appendFormValue(form, 'timestamps_granularity', props.timestampsGranularity)
    appendFormValue(form, 'diarize', props.diarize)
    appendFormValue(form, 'additional_formats', jsonValue(props.additionalFormats, 'Additional Formats'))
    appendFormValue(form, 'webhook', props.webhook)
    appendFormValue(form, 'webhook_id', props.webhookId)
    appendFormValue(form, 'webhook_metadata', jsonObject(props.webhookMetadata, 'Webhook Metadata'))
    appendFormValue(form, 'keyterms', stringArray(props.keyterms, 'Keyterms'))
    return elevenLabsRequest(context.auth, '/v1/speech-to-text', {
      method: 'POST',
      queryParams: cleanObject({ enable_logging: props.enableLogging }),
      body: form,
    })
  },
})

const getTranscript = jsonAction({
  name: 'get_transcript',
  displayName: 'Get Transcript',
  description: 'Retrieve a stored ElevenLabs speech-to-text transcript by ID.',
  path: props => `/v1/speech-to-text/transcripts/${encodeURIComponent(String(props.transcriptionId))}`,
  props: { transcriptionId: Property.ShortText({ displayName: 'Transcription ID', required: true }) },
})

const deleteTranscript = jsonAction({
  name: 'delete_transcript',
  displayName: 'Delete Transcript',
  description: 'Delete a stored speech-to-text transcript.',
  method: 'DELETE',
  path: props => {
    requireConfirmation(props, 'delete this transcript')
    return `/v1/speech-to-text/transcripts/${encodeURIComponent(String(props.transcriptionId))}`
  },
  props: {
    transcriptionId: Property.ShortText({ displayName: 'Transcription ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
})

const createDialogue = createAction({
  name: 'create_dialogue',
  displayName: 'Create Dialogue',
  description: 'Generate multi-voice dialogue audio from a JSON list of text and voice ID pairs.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    inputs: Property.Json({ displayName: 'Inputs', description: 'JSON array of objects with text and voice_id.', required: true }),
    model: modelDropdown(),
    outputFormat: Property.StaticDropdown({ displayName: 'Output Format', required: false, defaultValue: 'mp3_44100_128', options: { options: outputFormatOptions } }),
    languageCode: Property.ShortText({ displayName: 'Language Code', required: false }),
    voiceSettings: Property.Json({ displayName: 'Voice Settings', required: false }),
    pronunciationDictionaryLocators: Property.Json({ displayName: 'Pronunciation Dictionary Locators', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
    applyTextNormalization: Property.StaticDropdown({ displayName: 'Apply Text Normalization', required: false, defaultValue: 'auto', options: { options: [{ label: 'Auto', value: 'auto' }, { label: 'On', value: 'on' }, { label: 'Off', value: 'off' }] } }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const outputFormat = props.outputFormat || 'mp3_44100_128'
    const body = cleanObject({
      inputs: jsonArray(props.inputs, 'Inputs'),
      model_id: props.model,
      language_code: props.languageCode,
      settings: jsonObject(props.voiceSettings, 'Voice Settings'),
      pronunciation_dictionary_locators: jsonValue(props.pronunciationDictionaryLocators, 'Pronunciation Dictionary Locators'),
      seed: props.seed,
      apply_text_normalization: props.applyTextNormalization,
    })
    const result = await elevenLabsBinaryRequest(context.auth, '/v1/text-to-dialogue', {
      method: 'POST',
      queryParams: cleanObject({ output_format: outputFormat }),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      followRedirects: true,
    })
    return writeBinaryResult(context, 'elevenlabs-dialogue', result, outputFormatExtension(outputFormat))
  },
})

const createDialogueWithTimestamps = createAction({
  name: 'create_dialogue_with_timestamps',
  displayName: 'Create Dialogue With Timestamps',
  description: 'Generate multi-voice dialogue with timing metadata and save the returned audio.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    inputs: Property.Json({ displayName: 'Inputs', description: 'JSON array of objects with text and voice_id.', required: true }),
    model: modelDropdown(),
    outputFormat: Property.StaticDropdown({ displayName: 'Output Format', required: false, defaultValue: 'mp3_44100_128', options: { options: outputFormatOptions } }),
    languageCode: Property.ShortText({ displayName: 'Language Code', required: false }),
    voiceSettings: Property.Json({ displayName: 'Voice Settings', required: false }),
    pronunciationDictionaryLocators: Property.Json({ displayName: 'Pronunciation Dictionary Locators', required: false }),
    seed: Property.Number({ displayName: 'Seed', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const outputFormat = props.outputFormat || 'mp3_44100_128'
    const response = await elevenLabsRequest<JsonObject>(context.auth, '/v1/text-to-dialogue/with-timestamps', {
      method: 'POST',
      queryParams: cleanObject({ output_format: outputFormat }),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cleanObject({
        inputs: jsonArray(props.inputs, 'Inputs'),
        model_id: props.model,
        language_code: props.languageCode,
        settings: jsonObject(props.voiceSettings, 'Voice Settings'),
        pronunciation_dictionary_locators: jsonValue(props.pronunciationDictionaryLocators, 'Pronunciation Dictionary Locators'),
        seed: props.seed,
      })),
    })
    const audioFile = await writeBase64File(context, response.audio_base64, `elevenlabs-dialogue-with-timestamps.${outputFormatExtension(outputFormat)}`)
    return { ...response, audioFile }
  },
})

const generateSoundEffect = createAction({
  name: 'generate_sound_effect',
  displayName: 'Generate Sound Effect',
  description: 'Generate a sound effect audio file from text.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', required: true }),
    outputFormat: Property.StaticDropdown({ displayName: 'Output Format', required: false, defaultValue: 'mp3_44100_128', options: { options: outputFormatOptions } }),
    loop: Property.Checkbox({ displayName: 'Loop', required: false, defaultValue: false }),
    durationSeconds: Property.Number({ displayName: 'Duration Seconds', required: false }),
    promptInfluence: Property.Number({ displayName: 'Prompt Influence', required: false }),
    modelId: Property.ShortText({ displayName: 'Model ID', description: 'Defaults to eleven_text_to_sound_v2.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const outputFormat = props.outputFormat || 'mp3_44100_128'
    const result = await elevenLabsBinaryRequest(context.auth, '/v1/sound-generation', {
      method: 'POST',
      queryParams: cleanObject({ output_format: outputFormat }),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cleanObject({
        text: props.text,
        loop: props.loop,
        duration_seconds: props.durationSeconds,
        prompt_influence: props.promptInfluence,
        model_id: props.modelId,
      })),
      followRedirects: true,
    })
    return writeBinaryResult(context, 'elevenlabs-sound-effect', result, outputFormatExtension(outputFormat))
  },
})

const isolateAudio = createAction({
  name: 'isolate_audio',
  displayName: 'Isolate Audio',
  description: 'Remove background noise from an uploaded audio file.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    audio: Property.File({ displayName: 'Audio File', required: true }),
    fileFormat: Property.StaticDropdown({ displayName: 'Input File Format', required: false, defaultValue: 'other', options: { options: [{ label: 'Other', value: 'other' }, { label: 'PCM S16LE 16kHz', value: 'pcm_s16le_16' }] } }),
    previewImageBase64: Property.LongText({ displayName: 'Preview Image Base64', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'audio', props.audio, undefined, 'audio.mp3')
    appendFormValue(form, 'file_format', props.fileFormat)
    appendFormValue(form, 'preview_image', props.previewImageBase64)
    const result = await elevenLabsBinaryRequest(context.auth, '/v1/audio-isolation', { method: 'POST', body: form, followRedirects: true })
    return writeBinaryOrParseJson(context, 'elevenlabs-isolated-audio', result, 'mp3')
  },
})

const createForcedAlignment = createAction({
  name: 'create_forced_alignment',
  displayName: 'Create Forced Alignment',
  description: 'Align an audio file to text and return word/character timing.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Audio File', required: true }),
    text: Property.LongText({ displayName: 'Text', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, undefined, 'alignment-input')
    appendFormValue(form, 'text', props.text)
    return elevenLabsRequest(context.auth, '/v1/forced-alignment', { method: 'POST', body: form })
  },
})

const createDubbing = createAction({
  name: 'create_dubbing',
  displayName: 'Create Dubbing Project',
  description: 'Dub a provided audio or video file, source URL, or CSV-based manual input into a target language.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Audio or Video File', required: false }),
    sourceUrl: Property.ShortText({ displayName: 'Source URL', required: false }),
    csvFile: Property.File({ displayName: 'CSV File', required: false }),
    foregroundAudioFile: Property.File({ displayName: 'Foreground Audio File', required: false }),
    backgroundAudioFile: Property.File({ displayName: 'Background Audio File', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    sourceLang: Property.ShortText({ displayName: 'Source Language', required: false, defaultValue: 'auto' }),
    targetLang: Property.ShortText({ displayName: 'Target Language', required: true }),
    targetAccent: Property.ShortText({ displayName: 'Target Accent', required: false }),
    numSpeakers: Property.Number({ displayName: 'Number Of Speakers', required: false }),
    watermark: Property.Checkbox({ displayName: 'Watermark', required: false, defaultValue: false }),
    startTime: Property.Number({ displayName: 'Start Time', required: false }),
    endTime: Property.Number({ displayName: 'End Time', required: false }),
    highestResolution: Property.Checkbox({ displayName: 'Highest Resolution', required: false, defaultValue: false }),
    dropBackgroundAudio: Property.Checkbox({ displayName: 'Drop Background Audio', required: false, defaultValue: false }),
    useProfanityFilter: Property.Checkbox({ displayName: 'Use Profanity Filter', required: false }),
    dubbingStudio: Property.Checkbox({ displayName: 'Dubbing Studio', required: false, defaultValue: false }),
    disableVoiceCloning: Property.Checkbox({ displayName: 'Disable Voice Cloning', required: false, defaultValue: false }),
    mode: Property.StaticDropdown({ displayName: 'Mode', required: false, defaultValue: 'automatic', options: { options: [{ label: 'Automatic', value: 'automatic' }, { label: 'Manual', value: 'manual' }] } }),
    csvFps: Property.Number({ displayName: 'CSV FPS', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, undefined, 'dub-input')
    await appendFile(form, 'csv_file', props.csvFile, undefined, 'transcript.csv')
    await appendFile(form, 'foreground_audio_file', props.foregroundAudioFile, undefined, 'foreground.mp3')
    await appendFile(form, 'background_audio_file', props.backgroundAudioFile, undefined, 'background.mp3')
    appendFormValue(form, 'name', props.name)
    appendFormValue(form, 'source_url', props.sourceUrl)
    appendFormValue(form, 'source_lang', props.sourceLang)
    appendFormValue(form, 'target_lang', props.targetLang)
    appendFormValue(form, 'target_accent', props.targetAccent)
    appendFormValue(form, 'num_speakers', props.numSpeakers)
    appendFormValue(form, 'watermark', props.watermark)
    appendFormValue(form, 'start_time', props.startTime)
    appendFormValue(form, 'end_time', props.endTime)
    appendFormValue(form, 'highest_resolution', props.highestResolution)
    appendFormValue(form, 'drop_background_audio', props.dropBackgroundAudio)
    appendFormValue(form, 'use_profanity_filter', props.useProfanityFilter)
    appendFormValue(form, 'dubbing_studio', props.dubbingStudio)
    appendFormValue(form, 'disable_voice_cloning', props.disableVoiceCloning)
    appendFormValue(form, 'mode', props.mode)
    appendFormValue(form, 'csv_fps', props.csvFps)
    return elevenLabsRequest(context.auth, '/v1/dubbing', { method: 'POST', body: form })
  },
})

const listDubs = jsonAction({
  name: 'list_dubs',
  displayName: 'List Dubs',
  description: 'List dubbing projects with filters and pagination.',
  path: '/v1/dubbing',
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    dubbingStatus: Property.ShortText({ displayName: 'Dubbing Status', description: 'Example: queued, dubbing, dubbed, failed.', required: false }),
    dubbingStatuses: Property.Array({ displayName: 'Dubbing Statuses', required: false }),
    targetLanguageCodes: Property.Array({ displayName: 'Target Language Codes', required: false }),
    filterByCreator: Property.StaticDropdown({ displayName: 'Filter By Creator', required: false, defaultValue: 'all', options: { options: [{ label: 'All', value: 'all' }, { label: 'Personal', value: 'personal' }, { label: 'Shared', value: 'shared' }] } }),
    orderBy: Property.StaticDropdown({ displayName: 'Order By', required: false, defaultValue: 'created_at', options: { options: [{ label: 'Created At', value: 'created_at' }, { label: 'Name', value: 'name' }] } }),
    orderDirection: Property.StaticDropdown({ displayName: 'Order Direction', required: false, defaultValue: 'DESCENDING', options: { options: [{ label: 'Descending', value: 'DESCENDING' }, { label: 'Ascending', value: 'ASCENDING' }] } }),
  },
  query: props => ({
    cursor: props.cursor,
    page_size: props.pageSize,
    dubbing_status: props.dubbingStatus,
    dubbing_statuses: stringArray(props.dubbingStatuses, 'Dubbing Statuses'),
    target_language_codes: stringArray(props.targetLanguageCodes, 'Target Language Codes'),
    filter_by_creator: props.filterByCreator,
    order_by: props.orderBy,
    order_direction: props.orderDirection,
  }),
})

const getDub = jsonAction({
  name: 'get_dub',
  displayName: 'Get Dubbing Project',
  description: 'Get metadata for a dubbing project.',
  path: props => `/v1/dubbing/${encodeURIComponent(String(props.dubbingId))}`,
  props: { dubbingId: Property.ShortText({ displayName: 'Dubbing ID', required: true }) },
})

const getDubbedAudio = createAction({
  name: 'get_dubbed_audio',
  displayName: 'Get Dubbed Audio',
  description: 'Download dubbed audio or video for a completed dubbing project language.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    dubbingId: Property.ShortText({ displayName: 'Dubbing ID', required: true }),
    languageCode: Property.ShortText({ displayName: 'Language Code', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const result = await elevenLabsBinaryRequest(context.auth, `/v1/dubbing/${encodeURIComponent(String(props.dubbingId))}/audio/${encodeURIComponent(String(props.languageCode))}`, { followRedirects: true })
    return writeBinaryResult(context, 'elevenlabs-dubbed-audio', result, 'mp3')
  },
})

const getDubbedTranscript = jsonAction({
  name: 'get_dubbed_transcript',
  displayName: 'Get Dubbed Transcript',
  description: 'Fetch a dubbing transcript in SRT, WebVTT, or JSON format.',
  path: props => `/v1/dubbing/${encodeURIComponent(String(props.dubbingId))}/transcripts/${encodeURIComponent(String(props.languageCode))}/format/${encodeURIComponent(String(props.formatType))}`,
  props: {
    dubbingId: Property.ShortText({ displayName: 'Dubbing ID', required: true }),
    languageCode: Property.ShortText({ displayName: 'Language Code', description: "Use 'source' for the original media transcript.", required: true }),
    formatType: Property.StaticDropdown({ displayName: 'Format', required: true, defaultValue: 'srt', options: { options: [{ label: 'SRT', value: 'srt' }, { label: 'WebVTT', value: 'webvtt' }, { label: 'JSON', value: 'json' }] } }),
  },
})

const deleteDub = jsonAction({
  name: 'delete_dub',
  displayName: 'Delete Dubbing Project',
  description: 'Delete a dubbing project.',
  method: 'DELETE',
  path: props => {
    requireConfirmation(props, 'delete this dubbing project')
    return `/v1/dubbing/${encodeURIComponent(String(props.dubbingId))}`
  },
  props: {
    dubbingId: Property.ShortText({ displayName: 'Dubbing ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
})

function musicBody(props: JsonObject): JsonObject {
  return cleanObject({
    prompt: props.prompt,
    composition_plan: jsonValue(props.compositionPlan, 'Composition Plan'),
    music_length_ms: props.musicLengthMs,
    model_id: props.modelId,
    seed: props.seed,
    force_instrumental: props.forceInstrumental,
    respect_sections_durations: props.respectSectionsDurations,
    store_for_inpainting: props.storeForInpainting,
    sign_with_c2pa: props.signWithC2pa,
  })
}

const musicGenerationProps = {
  prompt: Property.LongText({ displayName: 'Prompt', required: false }),
  compositionPlan: Property.Json({ displayName: 'Composition Plan', description: 'Optional composition plan JSON. Do not provide with Prompt.', required: false }),
  musicLengthMs: Property.Number({ displayName: 'Music Length MS', required: false }),
  modelId: Property.StaticDropdown({ displayName: 'Music Model', required: false, defaultValue: 'music_v2', options: { options: [{ label: 'Music v2', value: 'music_v2' }, { label: 'Music v1', value: 'music_v1' }] } }),
  seed: Property.Number({ displayName: 'Seed', required: false }),
  forceInstrumental: Property.Checkbox({ displayName: 'Force Instrumental', required: false, defaultValue: false }),
  respectSectionsDurations: Property.Checkbox({ displayName: 'Respect Section Durations', required: false, defaultValue: true }),
  storeForInpainting: Property.Checkbox({ displayName: 'Store For Inpainting', required: false, defaultValue: false }),
  signWithC2pa: Property.Checkbox({ displayName: 'Sign With C2PA', required: false, defaultValue: false }),
  outputFormat: Property.StaticDropdown({ displayName: 'Output Format', required: false, defaultValue: 'auto', options: { options: musicOutputFormatOptions } }),
}

const composeMusic = createAction({
  name: 'compose_music',
  displayName: 'Compose Music',
  description: 'Generate a music file from a prompt or composition plan.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: musicGenerationProps,
  async run(context) {
    const props = context.propsValue as JsonObject
    const outputFormat = props.outputFormat || 'auto'
    const result = await elevenLabsBinaryRequest(context.auth, '/v1/music', {
      method: 'POST',
      queryParams: cleanObject({ output_format: outputFormat }),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(musicBody(props)),
      followRedirects: true,
    })
    return writeBinaryResult(context, 'elevenlabs-music', result, outputFormatExtension(outputFormat, 'mp3'))
  },
})

const composeMusicDetailed = jsonAction({
  name: 'compose_music_detailed',
  displayName: 'Compose Music Detailed',
  description: 'Generate music with a detailed response from the ElevenLabs music API.',
  method: 'POST',
  path: '/v1/music/detailed',
  props: musicGenerationProps,
  query: props => ({ output_format: props.outputFormat }),
  body: musicBody,
})

const createMusicCompositionPlan = jsonAction({
  name: 'create_music_composition_plan',
  displayName: 'Create Music Composition Plan',
  description: 'Generate a composition plan for ElevenLabs music generation.',
  method: 'POST',
  path: '/v1/music/plan',
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    musicLengthMs: Property.Number({ displayName: 'Music Length MS', required: false }),
    sourceCompositionPlan: Property.Json({ displayName: 'Source Composition Plan', required: false }),
    modelId: Property.StaticDropdown({ displayName: 'Music Model', required: false, defaultValue: 'music_v2', options: { options: [{ label: 'Music v2', value: 'music_v2' }, { label: 'Music v1', value: 'music_v1' }] } }),
  },
  body: props => ({
    prompt: props.prompt,
    music_length_ms: props.musicLengthMs,
    source_composition_plan: jsonValue(props.sourceCompositionPlan, 'Source Composition Plan'),
    model_id: props.modelId,
  }),
})

const uploadMusic = createAction({
  name: 'upload_music',
  displayName: 'Upload Music',
  description: 'Upload a music file for later inpainting or composition-plan extraction.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Music File', required: true }),
    extractCompositionPlan: Property.StaticDropdown({ displayName: 'Extract Composition Plan', required: false, options: { options: [{ label: 'Do Not Extract', value: '' }, { label: 'Music v2', value: 'music_v2' }, { label: 'Music v1', value: 'music_v1' }] } }),
    transcribe: Property.Checkbox({ displayName: 'Transcribe', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, undefined, 'music.mp3')
    appendFormValue(form, 'extract_composition_plan', props.extractCompositionPlan)
    appendFormValue(form, 'transcribe', props.transcribe)
    return elevenLabsRequest(context.auth, '/v1/music/upload', { method: 'POST', body: form })
  },
})

const separateMusicStems = createAction({
  name: 'separate_music_stems',
  displayName: 'Separate Music Stems',
  description: 'Separate a music file into two or six stems and return a ZIP file.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'Music File', required: true }),
    stemVariationId: Property.StaticDropdown({ displayName: 'Stem Variation', required: false, defaultValue: 'six_stems_v1', options: { options: [{ label: 'Six Stems', value: 'six_stems_v1' }, { label: 'Two Stems', value: 'two_stems_v1' }] } }),
    outputFormat: Property.StaticDropdown({ displayName: 'Output Format', required: false, defaultValue: 'mp3_44100_128', options: { options: outputFormatOptions } }),
    signWithC2pa: Property.Checkbox({ displayName: 'Sign With C2PA', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const form = new FormData()
    await appendFile(form, 'file', props.file, undefined, 'music.mp3')
    appendFormValue(form, 'stem_variation_id', props.stemVariationId)
    appendFormValue(form, 'sign_with_c2pa', props.signWithC2pa)
    const result = await elevenLabsBinaryRequest(context.auth, '/v1/music/stem-separation', {
      method: 'POST',
      queryParams: cleanObject({ output_format: props.outputFormat }),
      body: form,
      followRedirects: true,
    })
    return writeBinaryResult(context, 'elevenlabs-stems', result, 'zip')
  },
})

const listHistory = jsonAction({
  name: 'list_history',
  displayName: 'List History',
  description: 'List generated audio history items.',
  path: '/v1/history',
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    startAfterHistoryItemId: Property.ShortText({ displayName: 'Start After History Item ID', required: false }),
    voiceId: voiceDropdown('Voice', false),
    modelId: Property.ShortText({ displayName: 'Model ID', required: false }),
    dateBeforeUnix: Property.Number({ displayName: 'Date Before Unix', required: false }),
    dateAfterUnix: Property.Number({ displayName: 'Date After Unix', required: false }),
    sortDirection: Property.StaticDropdown({ displayName: 'Sort Direction', required: false, defaultValue: 'desc', options: { options: [{ label: 'Descending', value: 'desc' }, { label: 'Ascending', value: 'asc' }] } }),
    search: Property.ShortText({ displayName: 'Search', required: false }),
    source: Property.ShortText({ displayName: 'Source', description: 'Examples: TTS, STS, Dubbing, Audio Native, Projects, Flows.', required: false }),
  },
  query: props => ({
    page_size: props.pageSize,
    start_after_history_item_id: props.startAfterHistoryItemId,
    voice_id: props.voiceId,
    model_id: props.modelId,
    date_before_unix: props.dateBeforeUnix,
    date_after_unix: props.dateAfterUnix,
    sort_direction: props.sortDirection,
    search: props.search,
    source: props.source,
  }),
})

const getHistoryItem = jsonAction({
  name: 'get_history_item',
  displayName: 'Get History Item',
  description: 'Retrieve metadata for one generated history item.',
  path: props => `/v1/history/${encodeURIComponent(String(props.historyItemId))}`,
  props: { historyItemId: Property.ShortText({ displayName: 'History Item ID', required: true }) },
})

const getHistoryAudio = createAction({
  name: 'get_history_audio',
  displayName: 'Get History Audio',
  description: 'Download audio for a generated history item.',
  auth: elevenlabsAuth,
  requireAuth: true,
  props: { historyItemId: Property.ShortText({ displayName: 'History Item ID', required: true }) },
  async run(context) {
    const props = context.propsValue as JsonObject
    const result = await elevenLabsBinaryRequest(context.auth, `/v1/history/${encodeURIComponent(String(props.historyItemId))}/audio`, { followRedirects: true })
    return writeBinaryResult(context, 'elevenlabs-history-audio', result, 'mp3')
  },
})

const deleteHistoryItem = jsonAction({
  name: 'delete_history_item',
  displayName: 'Delete History Item',
  description: 'Delete a generated history item.',
  method: 'DELETE',
  path: props => {
    requireConfirmation(props, 'delete this history item')
    return `/v1/history/${encodeURIComponent(String(props.historyItemId))}`
  },
  props: {
    historyItemId: Property.ShortText({ displayName: 'History Item ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
})

const listPronunciationDictionaries = jsonAction({
  name: 'list_pronunciation_dictionaries',
  displayName: 'List Pronunciation Dictionaries',
  description: 'List pronunciation dictionaries with pagination.',
  path: '/v1/pronunciation-dictionaries',
  props: {
    cursor: Property.ShortText({ displayName: 'Cursor', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 30 }),
    sort: Property.StaticDropdown({ displayName: 'Sort', required: false, defaultValue: 'creation_time_unix', options: { options: [{ label: 'Creation Time', value: 'creation_time_unix' }, { label: 'Name', value: 'name' }] } }),
    sortDirection: Property.StaticDropdown({ displayName: 'Sort Direction', required: false, defaultValue: 'DESCENDING', options: { options: [{ label: 'Descending', value: 'DESCENDING' }, { label: 'Ascending', value: 'ASCENDING' }] } }),
  },
  query: props => ({ cursor: props.cursor, page_size: props.pageSize, sort: props.sort, sort_direction: props.sortDirection }),
})

const createPronunciationDictionaryFromRules = jsonAction({
  name: 'create_pronunciation_dictionary_from_rules',
  displayName: 'Create Pronunciation Dictionary From Rules',
  description: 'Create a pronunciation dictionary from alias or phoneme rules.',
  method: 'POST',
  path: '/v1/pronunciation-dictionaries/add-from-rules',
  props: {
    rules: Property.Json({ displayName: 'Rules', description: 'JSON array of alias or phoneme rules.', required: true }),
    name: Property.ShortText({ displayName: 'Name', required: true }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    permissionOnResource: Property.StaticDropdown({ displayName: 'Permission On Resource', required: false, options: { options: [{ label: 'Admin', value: 'admin' }, { label: 'Editor', value: 'editor' }, { label: 'Viewer', value: 'viewer' }] } }),
  },
  body: props => ({
    rules: jsonArray(props.rules, 'Rules'),
    name: props.name,
    description: props.description,
    permission_on_resource: props.permissionOnResource,
  }),
})

const addPronunciationDictionaryRules = jsonAction({
  name: 'add_pronunciation_dictionary_rules',
  displayName: 'Add Pronunciation Dictionary Rules',
  description: 'Add alias or phoneme rules to an existing pronunciation dictionary.',
  method: 'POST',
  path: props => `/v1/pronunciation-dictionaries/${encodeURIComponent(String(props.pronunciationDictionaryId))}/add-rules`,
  props: {
    pronunciationDictionaryId: Property.ShortText({ displayName: 'Pronunciation Dictionary ID', required: true }),
    rules: Property.Json({ displayName: 'Rules', description: 'JSON array of alias or phoneme rules.', required: true }),
  },
  body: props => ({ rules: jsonArray(props.rules, 'Rules') }),
})

const getUser = jsonAction({ name: 'get_user', displayName: 'Get User', description: 'Get the current ElevenLabs user.', path: '/v1/user' })
const getSubscription = jsonAction({ name: 'get_subscription', displayName: 'Get Subscription', description: 'Get current ElevenLabs user subscription details.', path: '/v1/user/subscription' })

const listWorkspaceWebhooks = jsonAction({
  name: 'list_workspace_webhooks',
  displayName: 'List Workspace Webhooks',
  description: 'List configured ElevenLabs workspace webhooks.',
  path: '/v1/workspace/webhooks',
  props: { includeUsages: Property.Checkbox({ displayName: 'Include Usages', required: false, defaultValue: false }) },
  query: props => ({ include_usages: props.includeUsages }),
})

const createWorkspaceWebhook = jsonAction({
  name: 'create_workspace_webhook',
  displayName: 'Create Workspace Webhook',
  description: 'Create an HMAC-authenticated ElevenLabs workspace webhook.',
  method: 'POST',
  path: '/v1/workspace/webhooks',
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', required: true }),
    headers: Property.Json({ displayName: 'Headers', description: 'Optional custom delivery headers as a JSON object.', required: false }),
  },
  body: props => ({
    settings: cleanObject({
      auth_type: 'hmac',
      name: props.name,
      webhook_url: props.webhookUrl,
      headers: jsonObject(props.headers, 'Headers'),
    }),
  }),
})

const updateWorkspaceWebhook = jsonAction({
  name: 'update_workspace_webhook',
  displayName: 'Update Workspace Webhook',
  description: 'Update an ElevenLabs workspace webhook.',
  method: 'PATCH',
  path: props => `/v1/workspace/webhooks/${encodeURIComponent(String(props.webhookId))}`,
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    isDisabled: Property.Checkbox({ displayName: 'Is Disabled', required: true, defaultValue: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    retryEnabled: Property.Checkbox({ displayName: 'Retry Enabled', required: false }),
    headers: Property.Json({ displayName: 'Headers', required: false }),
  },
  body: props => ({
    is_disabled: props.isDisabled,
    name: props.name,
    retry_enabled: props.retryEnabled,
    headers: jsonObject(props.headers, 'Headers'),
  }),
})

const deleteWorkspaceWebhook = jsonAction({
  name: 'delete_workspace_webhook',
  displayName: 'Delete Workspace Webhook',
  description: 'Delete an ElevenLabs workspace webhook.',
  method: 'DELETE',
  path: props => {
    requireConfirmation(props, 'delete this workspace webhook')
    return `/v1/workspace/webhooks/${encodeURIComponent(String(props.webhookId))}`
  },
  props: {
    webhookId: Property.ShortText({ displayName: 'Webhook ID', required: true }),
    confirmDelete: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
})

const customApiCall = createAction({
  auth: elevenlabsAuth,
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: customApiCallDescription,
  requireAuth: true,
  props: {
    url: Property.DynamicProperties({
      auth: elevenlabsAuth,
      displayName: '',
      required: true,
      refreshers: [],
      props: async ({ auth }) => {
        const baseUrl = auth ? getAuth(auth).baseUrl : REGION_BASE_URLS.default
        return {
          url: Property.ShortText({
            displayName: 'URL',
            description: `You can either use the full URL or the relative path to the base URL i.e ${baseUrl}/resource or /resource`,
            required: true,
            defaultValue: auth ? baseUrl : '',
          }),
        }
      },
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
          { label: 'HEAD', value: 'HEAD' },
        ],
      },
    }),
    headers: Property.Object({
      displayName: 'Headers',
      description: 'Authorization headers are injected automatically from your connection.',
      required: true,
    }),
    queryParams: Property.Object({
      displayName: 'Query Parameters',
      required: true,
    }),
    body_type: Property.StaticDropdown({
      displayName: 'Body Type',
      required: false,
      defaultValue: 'none',
      options: {
        disabled: false,
        options: [
          { label: 'None', value: 'none' },
          { label: 'JSON', value: 'json' },
          { label: 'Form Data', value: 'form_data' },
          { label: 'Raw', value: 'raw' },
        ],
      },
    }),
    body: Property.DynamicProperties({
      auth: elevenlabsAuth,
      displayName: 'Body',
      refreshers: ['body_type'],
      required: false,
      props: async ({ body_type }) => {
        const fields: Record<string, any> = {}
        const bodyType = String(body_type || 'none')
        if (bodyType === 'json') {
          fields.data = Property.Json({
            displayName: 'JSON Body',
            required: true,
          })
          return fields
        }
        if (bodyType === 'raw') {
          fields.data = Property.LongText({
            displayName: 'Raw Body',
            required: true,
          })
          return fields
        }
        if (bodyType === 'form_data') {
          fields.data = Property.Array({
            displayName: 'Form Data',
            required: true,
            properties: {
              fieldName: Property.ShortText({ displayName: 'Field Name', required: true }),
              fieldType: Property.StaticDropdown({
                displayName: 'Field Type',
                required: true,
                options: {
                  disabled: false,
                  options: [
                    { label: 'Text', value: 'text' },
                    { label: 'File', value: 'file' },
                  ],
                },
              }),
              textFieldValue: Property.LongText({ displayName: 'Text Field Value', required: false }),
              fileFieldValue: Property.File({ displayName: 'File Field Value', required: false }),
            },
          })
          return fields
        }
        return fields
      },
    }),
    response_is_binary: Property.Checkbox({
      displayName: 'Response is Binary ?',
      description: 'Enable for files like PDFs, images, etc.',
      required: false,
      defaultValue: false,
    }),
    failsafe: Property.Checkbox({
      displayName: 'No Error on Failure',
      required: false,
    }),
    timeout: Property.Number({
      displayName: 'Timeout (in seconds)',
      required: false,
    }),
    followRedirects: Property.Checkbox({
      displayName: 'Follow redirects',
      required: false,
      defaultValue: false,
    }),
  },
  async run(context) {
    const propsValue = context.propsValue as {
      url: string | { url?: string }
      method: string
      headers?: JsonObject
      queryParams?: JsonObject
      body_type?: string
      body?: unknown
      response_is_binary?: boolean
      failsafe?: boolean
      timeout?: number
      followRedirects?: boolean
    }
    const method = String(propsValue.method || 'GET')
    const headers: Record<string, string> = {
      ...Object.fromEntries(Object.entries(propsValue.headers ?? {}).map(([key, value]) => [key, String(value)])),
    }
    const body = await makeBody(String(propsValue.body_type ?? 'none'), propsValue.body, headers)
    const requestOptions = {
      method,
      queryParams: propsValue.queryParams,
      headers,
      body: ['GET', 'HEAD'].includes(method) ? undefined : body,
      timeoutMs: propsValue.timeout ? Number(propsValue.timeout) * 1000 : undefined,
      followRedirects: Boolean(propsValue.followRedirects),
    }

    if (propsValue.response_is_binary) {
      try {
        const { response, bytes } = await elevenLabsBinaryRequest(context.auth, unwrapDynamicUrl(propsValue.url), requestOptions)
        const responseHeaders = Object.fromEntries(response.headers.entries())
        if (!response.ok) {
          const message = new TextDecoder().decode(bytes)
          const errorMessage = `ElevenLabs API error (${response.status}): ${message}`
          if (propsValue.failsafe) return errorMessage
          throw new Error(errorMessage)
        }
        const extension = contentTypeExtension(response.headers.get('content-type'))
        const file = await context.files.write(fileWriteInput(context, `output.${extension}`, bytes))
        return { status: response.status, headers: responseHeaders, body: file }
      } catch (error) {
        if (propsValue.failsafe) {
          return error instanceof Error ? error.message : String(error)
        }
        throw error
      }
    }

    try {
      const controller = requestOptions.timeoutMs && requestOptions.timeoutMs > 0 ? new AbortController() : undefined
      const timeout = controller ? setTimeout(() => controller.abort(), requestOptions.timeoutMs) : undefined
      let response: Response
      try {
        const { apiKey, baseUrl } = getAuth(context.auth)
        response = await fetchWithScopedRedirects(buildElevenLabsUrl(context.auth, unwrapDynamicUrl(propsValue.url), propsValue.queryParams), {
          method,
          headers: {
            Accept: 'application/json',
            ...headers,
            'xi-api-key': apiKey,
          },
          body: requestOptions.body,
          signal: controller?.signal,
        }, new URL(baseUrl).origin, requestOptions.followRedirects)
      } finally {
        if (timeout) clearTimeout(timeout)
      }
      const responseHeaders = Object.fromEntries(response.headers.entries())
      const bodyValue = await parseResponse(response)
      const result = { status: response.status, headers: responseHeaders, body: bodyValue }
      if (!response.ok) {
        const errorMessage = `ElevenLabs API error (${response.status}): ${typeof bodyValue === 'string' ? bodyValue : JSON.stringify(bodyValue)}`
        if (propsValue.failsafe) return errorMessage
        throw new Error(errorMessage)
      }
      return result
    } catch (error) {
      if (propsValue.failsafe) {
        return error instanceof Error ? error.message : String(error)
      }
      throw error
    }
  },
})

function listPollingTrigger(params: {
  name: string
  displayName: string
  description: string
  path: string
  listKeys: string[]
  idKeys: string[]
  storeKey: string
  props?: Record<string, any>
  query?: (props: JsonObject) => JsonObject
  sampleData: JsonObject
}) {
  return createTrigger({
    name: params.name,
    displayName: params.displayName,
    description: params.description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: params.props ?? {},
    sampleData: params.sampleData,
    async onEnable(context) {
      const props = context.propsValue as JsonObject
      const response = await elevenLabsRequest(context.auth, params.path, { queryParams: params.query ? cleanObject(params.query(props)) : undefined })
      await context.store.put(params.storeKey, responseArray(response, params.listKeys).map(item => stableId(item, params.idKeys)))
    },
    async onDisable(context) {
      await context.store.delete(params.storeKey)
    },
    async run(context) {
      const props = context.propsValue as JsonObject
      const seen = new Set(((await context.store.get(params.storeKey)) as string[] | null) ?? [])
      const response = await elevenLabsRequest(context.auth, params.path, { queryParams: params.query ? cleanObject(params.query(props)) : undefined })
      const items = responseArray(response, params.listKeys)
      const fresh = items.filter(item => !seen.has(stableId(item, params.idKeys)))
      await context.store.put(params.storeKey, items.map(item => stableId(item, params.idKeys)))
      return fresh
    },
  })
}

const newHistoryItem = listPollingTrigger({
  name: 'new_history_item',
  displayName: 'New History Item',
  description: 'Triggers when a new generated audio history item appears.',
  path: '/v1/history',
  listKeys: ['history', 'items'],
  idKeys: ['history_item_id', 'id', 'request_id'],
  storeKey: 'elevenlabsSeenHistoryIds',
  props: {
    pageSize: Property.Number({ displayName: 'Items To Check', required: false, defaultValue: 100 }),
    source: Property.ShortText({ displayName: 'Source', required: false }),
  },
  query: props => ({ page_size: props.pageSize || 100, source: props.source }),
  sampleData: {
    history_item_id: 'abc123',
    voice_name: 'Rachel',
    model_id: 'eleven_multilingual_v2',
    date_unix: 1714204800,
  },
})

const newVoice = listPollingTrigger({
  name: 'new_voice',
  displayName: 'New Voice',
  description: 'Triggers when a new voice appears in the account or workspace voice list.',
  path: '/v2/voices',
  listKeys: ['voices'],
  idKeys: ['voice_id', 'voiceId', 'id'],
  storeKey: 'elevenlabsSeenVoiceIds',
  props: {
    pageSize: Property.Number({ displayName: 'Voices To Check', required: false, defaultValue: 100 }),
    voiceType: Property.ShortText({ displayName: 'Voice Type', required: false }),
    category: Property.ShortText({ displayName: 'Category', required: false }),
  },
  query: props => ({ page_size: props.pageSize || 100, voice_type: props.voiceType, category: props.category, include_total_count: false }),
  sampleData: {
    voice_id: '21m00Tcm4TlvDq8ikWAM',
    name: 'Narrator',
    category: 'cloned',
  },
})

const newPronunciationDictionary = listPollingTrigger({
  name: 'new_pronunciation_dictionary',
  displayName: 'New Pronunciation Dictionary',
  description: 'Triggers when a new pronunciation dictionary appears.',
  path: '/v1/pronunciation-dictionaries',
  listKeys: ['pronunciation_dictionaries'],
  idKeys: ['id', 'pronunciation_dictionary_id'],
  storeKey: 'elevenlabsSeenPronunciationDictionaryIds',
  props: {
    pageSize: Property.Number({ displayName: 'Dictionaries To Check', required: false, defaultValue: 30 }),
  },
  query: props => ({ page_size: props.pageSize || 30 }),
  sampleData: {
    id: 'dict_123',
    name: 'Brand names',
    latest_version_id: 'ver_123',
  },
})

const newWorkspaceWebhook = listPollingTrigger({
  name: 'new_workspace_webhook',
  displayName: 'New Workspace Webhook',
  description: 'Triggers when a new ElevenLabs workspace webhook appears.',
  path: '/v1/workspace/webhooks',
  listKeys: ['webhooks'],
  idKeys: ['webhook_id', 'id'],
  storeKey: 'elevenlabsSeenWebhookIds',
  props: {
    includeUsages: Property.Checkbox({ displayName: 'Include Usages', required: false, defaultValue: false }),
  },
  query: props => ({ include_usages: props.includeUsages }),
  sampleData: {
    webhook_id: 'wh_123',
    name: 'STT callback',
    auth_type: 'hmac',
  },
})

const dubStatusChanged = createTrigger({
  name: 'dub_status_changed',
  displayName: 'Dubbing Status Changed',
  description: 'Triggers when a selected dubbing project changes status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    dubbingId: Property.ShortText({ displayName: 'Dubbing ID', required: true }),
  },
  sampleData: {
    dubbing_id: '21m00Tcm4TlvDq8ikWAM',
    previousStatus: 'queued',
    status: 'dubbing',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    const response = await elevenLabsRequest(context.auth, `/v1/dubbing/${encodeURIComponent(String(props.dubbingId))}`)
    await context.store.put(`dubStatus:${String(props.dubbingId)}`, statusOf(response))
  },
  async onDisable(context) {
    const props = context.propsValue as JsonObject
    await context.store.delete(`dubStatus:${String(props.dubbingId)}`)
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const key = `dubStatus:${String(props.dubbingId)}`
    const previousStatus = ((await context.store.get(key)) as string | null) ?? ''
    const response = await elevenLabsRequest<JsonObject>(context.auth, `/v1/dubbing/${encodeURIComponent(String(props.dubbingId))}`)
    const currentStatus = statusOf(response)
    await context.store.put(key, currentStatus)
    if (!currentStatus || currentStatus === previousStatus) return []
    return [{ ...response, previousStatus }]
  },
})

const dubCompleted = createTrigger({
  name: 'dub_completed',
  displayName: 'Dubbing Completed',
  description: 'Triggers once when a selected dubbing project reaches a completed/dubbed state.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    dubbingId: Property.ShortText({ displayName: 'Dubbing ID', required: true }),
  },
  sampleData: {
    dubbing_id: '21m00Tcm4TlvDq8ikWAM',
    status: 'dubbed',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonObject
    await context.store.put(`dubCompleted:${String(props.dubbingId)}`, false)
  },
  async onDisable(context) {
    const props = context.propsValue as JsonObject
    await context.store.delete(`dubCompleted:${String(props.dubbingId)}`)
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const key = `dubCompleted:${String(props.dubbingId)}`
    if (Boolean(await context.store.get(key))) return []
    const response = await elevenLabsRequest<JsonObject>(context.auth, `/v1/dubbing/${encodeURIComponent(String(props.dubbingId))}`)
    if (!['dubbed', 'completed', 'done'].includes(statusOf(response).toLowerCase())) return []
    await context.store.put(key, true)
    return [response]
  },
})

export const elevenlabs = createPiece({
  displayName: 'ElevenLabs',
  auth: elevenlabsAuth,
  minimumSupportedRelease: '0.73.0',
  logoUrl: 'https://weavz.io/integrations/elevenlabs.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  description: 'Generate speech, dialogue, music, sound effects, transcripts, dubbing, voice clones, and manage ElevenLabs workspace assets.',
  actions: [
    listModels,
    listVoices,
    getVoice,
    createVoiceClone,
    editVoice,
    deleteVoice,
    getVoiceSettings,
    updateVoiceSettings,
    textToSpeech,
    textToSpeechWithTimestamps,
    speechToSpeech,
    createTranscript,
    getTranscript,
    deleteTranscript,
    createDialogue,
    createDialogueWithTimestamps,
    generateSoundEffect,
    isolateAudio,
    createForcedAlignment,
    createDubbing,
    listDubs,
    getDub,
    getDubbedAudio,
    getDubbedTranscript,
    deleteDub,
    composeMusic,
    composeMusicDetailed,
    createMusicCompositionPlan,
    uploadMusic,
    separateMusicStems,
    listHistory,
    getHistoryItem,
    getHistoryAudio,
    deleteHistoryItem,
    listPronunciationDictionaries,
    createPronunciationDictionaryFromRules,
    addPronunciationDictionaryRules,
    getUser,
    getSubscription,
    listWorkspaceWebhooks,
    createWorkspaceWebhook,
    updateWorkspaceWebhook,
    deleteWorkspaceWebhook,
    customApiCall,
  ],
  triggers: [
    newHistoryItem,
    newVoice,
    newPronunciationDictionary,
    newWorkspaceWebhook,
    dubStatusChanged,
    dubCompleted,
  ],
})
