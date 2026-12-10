import { Hono } from 'hono'
import type { AuthContext } from '@weavz/core/auth'
import type { AppBindings, AppContext } from './_helpers'
import { errorResponse, requireOrg } from './_helpers'

const route = new Hono<AppBindings>()

const MAX_AUDIO_BYTES = 5 * 1024 * 1024
const MAX_TRANSCRIPT_CHARS = 20_000
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'
const OPENAI_BASE_URL = 'https://api.openai.com/v1'
const OPENROUTER_DEFAULT_MODEL = 'openai/gpt-4o-mini-transcribe'
const OPENAI_DEFAULT_MODEL = 'gpt-4o-mini-transcribe'
const CLOUDFLARE_AI_DEFAULT_MODEL = '@cf/openai/whisper'

const AUDIO_MIME_PREFIXES = ['audio/']
const AUDIO_MIME_TYPES = new Set([
  'video/webm',
  'application/octet-stream',
])

route.post('/api/v1/playground/transcribe', requireOrg, async (c: AppContext) => {
  const authContext = c.get('authContext') as AuthContext | undefined
  if (authContext?.authMethod !== 'session') {
    return errorResponse(c, 403, 'Dashboard session required', 'SESSION_REQUIRED')
  }
  if (!c.req.header('x-requested-with')) {
    return errorResponse(c, 403, 'Missing CSRF header', 'CSRF_FAILED')
  }

  const contentLength = Number(c.req.header('content-length') || 0)
  if (contentLength > MAX_AUDIO_BYTES + 32_768) {
    return errorResponse(c, 400, 'Audio clip is too large', 'AUDIO_TOO_LARGE', {
      maxBytes: MAX_AUDIO_BYTES,
    })
  }

  const runtime = c.get('runtime')
  const providerConfig = resolveProvider(runtime.config)
  if (!isProviderConfigured(providerConfig)) {
    return errorResponse(c, 503, 'Voice transcription is not configured', 'TRANSCRIPTION_NOT_CONFIGURED')
  }

  const form = await c.req.formData()
  const fileEntry = form.get('file') as unknown
  if (!isUploadedAudioFile(fileEntry)) {
    return errorResponse(c, 400, 'Audio file is required', 'VALIDATION_ERROR')
  }
  const file = fileEntry
  if (file.size <= 0) {
    return errorResponse(c, 400, 'Audio file is empty', 'VALIDATION_ERROR')
  }
  if (file.size > MAX_AUDIO_BYTES) {
    return errorResponse(c, 400, 'Audio clip is too large', 'AUDIO_TOO_LARGE', {
      maxBytes: MAX_AUDIO_BYTES,
    })
  }
  if (!isAudioFile(file)) {
    return errorResponse(c, 400, 'Unsupported audio type', 'UNSUPPORTED_AUDIO_TYPE')
  }

  const language = normalizeLanguage(form.get('language'))

  try {
    const result = providerConfig.provider === 'cloudflare-ai'
      ? await transcribeWithCloudflareAi(file, providerConfig)
      : providerConfig.provider === 'openrouter'
        ? await transcribeWithOpenRouter(file, language, providerConfig)
        : await transcribeWithOpenAiCompatible(file, language, providerConfig)

    return c.json({
      text: result.text.slice(0, MAX_TRANSCRIPT_CHARS),
      provider: providerConfig.provider,
      model: providerConfig.model,
      usage: result.usage,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Transcription failed'
    return errorResponse(c, 502, message, 'TRANSCRIPTION_PROVIDER_ERROR')
  }
})

interface CloudflareAiBinding {
  run(model: string, input: unknown): Promise<unknown>
}

type ProviderConfig = CloudflareAiProviderConfig | HttpProviderConfig

interface HttpProviderConfig {
  provider: 'openrouter' | 'openai'
  apiKey: string
  baseUrl: string
  model: string
}

interface CloudflareAiProviderConfig {
  provider: 'cloudflare-ai'
  model: string
  ai?: CloudflareAiBinding
}

function resolveProvider(config: {
  voiceTranscriptionProvider?: string
  voiceTranscriptionApiKey?: string
  voiceTranscriptionBaseUrl?: string
  voiceTranscriptionModel?: string
  voiceTranscriptionAiBinding?: CloudflareAiBinding
  dashboardUrl?: string
  publicUrl: string
}): ProviderConfig {
  const configuredProvider = config.voiceTranscriptionProvider?.trim().toLowerCase()
  if (configuredProvider === 'cloudflare-ai' || configuredProvider === 'workers-ai' || configuredProvider === 'cf-ai') {
    return {
      provider: 'cloudflare-ai',
      model: config.voiceTranscriptionModel?.trim() || CLOUDFLARE_AI_DEFAULT_MODEL,
      ai: config.voiceTranscriptionAiBinding,
    }
  }

  const configuredBase = config.voiceTranscriptionBaseUrl?.trim()
  const inferredProvider = configuredProvider === 'openrouter'
    || (!configuredProvider && configuredBase?.includes('openrouter.ai'))
    ? 'openrouter'
    : 'openai'
  const provider = inferredProvider === 'openrouter' ? 'openrouter' : 'openai'

  const baseUrl = configuredBase || (provider === 'openrouter' ? OPENROUTER_BASE_URL : OPENAI_BASE_URL)
  const model = config.voiceTranscriptionModel?.trim()
    || (provider === 'openrouter' ? OPENROUTER_DEFAULT_MODEL : OPENAI_DEFAULT_MODEL)

  return {
    provider,
    apiKey: config.voiceTranscriptionApiKey?.trim() || '',
    baseUrl: baseUrl.replace(/\/+$/, ''),
    model,
  }
}

function isProviderConfigured(config: ProviderConfig): boolean {
  if (config.provider === 'cloudflare-ai') return Boolean(config.ai)
  return Boolean(config.apiKey)
}

interface UploadedAudioFile {
  name: string
  type: string
  size: number
  arrayBuffer(): Promise<ArrayBuffer>
}

function isUploadedAudioFile(value: unknown): value is UploadedAudioFile {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof (value as UploadedAudioFile).name === 'string' &&
    typeof (value as UploadedAudioFile).type === 'string' &&
    typeof (value as UploadedAudioFile).size === 'number' &&
    typeof (value as UploadedAudioFile).arrayBuffer === 'function',
  )
}

function isAudioFile(file: UploadedAudioFile): boolean {
  const type = file.type.split(';', 1)[0].toLowerCase()
  if (AUDIO_MIME_PREFIXES.some(prefix => type.startsWith(prefix))) return true
  if (AUDIO_MIME_TYPES.has(type)) return true
  return /\.(aac|aiff?|flac|m4a|mp3|mp4|mpeg|oga|ogg|opus|wav|webm)$/i.test(file.name)
}

function normalizeLanguage(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const language = value.trim().toLowerCase()
  return /^[a-z]{2}(-[a-z]{2})?$/.test(language) ? language : undefined
}

function inferAudioFormat(file: UploadedAudioFile): string {
  const mime = file.type.split(';', 1)[0].toLowerCase()
  if (mime.includes('webm')) return 'webm'
  if (mime.includes('mpeg')) return 'mp3'
  if (mime.includes('mp4')) return 'mp4'
  if (mime.includes('ogg') || mime.includes('opus')) return 'ogg'
  if (mime.includes('wav')) return 'wav'
  if (mime.includes('flac')) return 'flac'
  const extension = file.name.split('.').pop()?.toLowerCase()
  if (extension) return extension === 'oga' ? 'ogg' : extension
  return 'webm'
}

function endpoint(baseUrl: string): string {
  return baseUrl.endsWith('/audio/transcriptions')
    ? baseUrl
    : `${baseUrl}/audio/transcriptions`
}

async function transcribeWithOpenRouter(
  file: UploadedAudioFile,
  language: string | undefined,
  config: HttpProviderConfig,
): Promise<{ text: string; usage?: unknown }> {
  const body: Record<string, unknown> = {
    input_audio: {
      data: arrayBufferToBase64(await file.arrayBuffer()),
      format: inferAudioFormat(file),
    },
    model: config.model,
  }
  if (language) body.language = language

  const res = await fetch(endpoint(config.baseUrl), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const data = await parseProviderJson(res)
  return {
    text: typeof data.text === 'string' ? data.text : '',
    usage: data.usage,
  }
}

async function transcribeWithCloudflareAi(
  file: UploadedAudioFile,
  config: CloudflareAiProviderConfig,
): Promise<{ text: string; usage?: unknown }> {
  if (!config.ai) throw new Error('Cloudflare Workers AI binding is not configured.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const result = await config.ai.run(config.model, { audio: Array.from(bytes) }) as Record<string, unknown>
  return {
    text: typeof result.text === 'string' ? result.text : '',
    usage: result.usage,
  }
}

async function transcribeWithOpenAiCompatible(
  file: UploadedAudioFile,
  language: string | undefined,
  config: HttpProviderConfig,
): Promise<{ text: string; usage?: unknown }> {
  const form = new FormData()
  form.set('file', file as unknown as Blob, file.name)
  form.set('model', config.model)
  form.set('response_format', 'json')
  if (language) form.set('language', language)

  const res = await fetch(endpoint(config.baseUrl), {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey}` },
    body: form,
  })
  const data = await parseProviderJson(res)
  return {
    text: typeof data.text === 'string' ? data.text : '',
    usage: data.usage,
  }
}

async function parseProviderJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text()
  let data: Record<string, unknown> = {}
  try {
    data = text ? JSON.parse(text) as Record<string, unknown> : {}
  } catch {
    data = {}
  }

  if (!res.ok) {
    const error = data.error as { message?: string } | string | undefined
    const message = typeof error === 'string' ? error : error?.message
    throw new Error(message || `Transcription provider returned ${res.status}`)
  }

  if (typeof data.text !== 'string' || data.text.trim().length === 0) {
    throw new Error('Transcription provider returned no text')
  }
  return data
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

export default route
