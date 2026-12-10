import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.musicfy.lol/v1'

type JsonRecord = Record<string, unknown>
type MusicfyMethod = 'GET' | 'POST'

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function parseJson(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function jsonValue(value: unknown, label: string): unknown {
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

function jsonObject(value: unknown, label: string): JsonRecord {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return {}
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function cleanObject(value: JsonRecord): JsonRecord {
  const cleaned: JsonRecord = {}
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null || item === '') continue
    if (Array.isArray(item) && item.length === 0) continue
    if (isRecord(item) && Object.keys(item).length === 0) continue
    cleaned[key] = item
  }
  return cleaned
}

function musicfyToken(auth: unknown): string {
  return secretTextValue(auth, 'Musicfy API token')
}

function requestUrl(path: string, query?: JsonRecord): URL {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Musicfy API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(BASE_URL)) throw new Error(`Musicfy API path must be relative to ${BASE_URL}.`)
  const withoutBase = trimmed.startsWith(BASE_URL) ? trimmed.slice(BASE_URL.length) : trimmed
  const cleanPath = withoutBase.startsWith('/') ? withoutBase : `/${withoutBase}`
  const url = new URL(`${BASE_URL}${cleanPath}`)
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

async function musicfyRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: MusicfyMethod; query?: JsonRecord; body?: JsonRecord | FormData } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const body = options.body
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method,
    headers: {
      Authorization: `Bearer ${musicfyToken(auth)}`,
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined || method === 'GET' ? undefined : isForm ? body : JSON.stringify(body),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) throw new Error(`Musicfy API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  return (response.status === 204 ? { success: true } : parsed) as T
}

async function appendFile(form: FormData, file: unknown, filename?: unknown): Promise<void> {
  const resolved = await resolveFileInput(file, { defaultFilename: filename ? String(filename) : 'musicfy-upload' })
  const bytes = resolved.bytes
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  form.append('file', new Blob([buffer], { type: resolved.mimeType }), filename ? String(filename) : resolved.filename || 'musicfy-upload')
}

function appendFormValue(form: FormData, field: string, value: unknown): void {
  if (value === undefined || value === null || value === '') return
  form.append(field, typeof value === 'boolean' ? String(value) : String(value))
}

function requireAudioInput(props: JsonRecord): void {
  if (props.file && props.fileUrl) throw new Error('Provide either File or File URL, not both.')
  if (!props.file && !props.fileUrl) throw new Error('Provide File or File URL.')
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function filenameFromDisposition(header: string | null): string | undefined {
  if (!header) return undefined
  const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(header)
  const value = match?.[1] || match?.[2]
  return value ? decodeURIComponent(value) : undefined
}

function assertMusicfyAudioUrl(value: unknown): string {
  if (!value) throw new Error('Audio URL is required.')
  const url = new URL(String(value))
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Audio URL must be HTTP or HTTPS.')
  if (url.hostname !== 'audio.musicfy.lol' && url.hostname !== 'api.musicfy.lol' && !url.hostname.endsWith('.musicfy.lol')) {
    throw new Error('Audio URL must be a Musicfy result URL.')
  }
  return url.toString()
}

async function downloadAudio(urlInput: unknown, filename?: unknown): Promise<JsonRecord> {
  const url = assertMusicfyAudioUrl(urlInput)
  const response = await fetch(url)
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Musicfy audio download error (${response.status}): ${text}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const mimeType = response.headers.get('content-type') || 'audio/mpeg'
  const fileName = filename ? String(filename) : filenameFromDisposition(response.headers.get('content-disposition')) || url.split('/').filter(Boolean).pop() || 'musicfy-audio'
  const base64 = bytesToBase64(bytes)
  return {
    fileName,
    mimeType,
    byteLength: bytes.byteLength,
    base64,
    dataUri: `data:${mimeType};base64,${base64}`,
  }
}

function voicesArray(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function stableVoiceId(value: JsonRecord): string {
  return String(value.id ?? value.artist ?? JSON.stringify(value))
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra request fields from the current Musicfy OpenAPI schema.',
  required: false,
})

const listVoices = createAction({
  name: 'list_voices',
  displayName: 'List Voices',
  description: 'List Musicfy royalty-free, parody, instrument, or custom voices.',
  requireAuth: true,
  props: {
    voiceTypes: Property.ShortText({
      displayName: 'Voice Types',
      description: 'Comma-separated Musicfy voice type filter. Defaults to instrument, parody, royalty_free.',
      required: false,
      defaultValue: 'instrument, parody, royalty_free',
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return musicfyRequest(context.auth, '/voices', {
      query: cleanObject({ voice_types: props.voiceTypes }),
    })
  },
})

const getVoice = createAction({
  name: 'get_voice',
  displayName: 'Get Voice',
  description: 'Get a Musicfy voice by ID.',
  requireAuth: true,
  props: {
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return musicfyRequest(context.auth, `/voices/${encodeURIComponent(String(props.voiceId))}`)
  },
})

const convertVoice = createAction({
  name: 'convert_voice',
  displayName: 'Convert Voice',
  description: 'Convert an uploaded or hosted audio clip to a Musicfy voice. Result URLs are short-lived per Musicfy docs.',
  requireAuth: true,
  props: {
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: true }),
    file: Property.File({ displayName: 'File', required: false }),
    fileUrl: Property.ShortText({ displayName: 'File URL', description: 'Publicly accessible audio file URL. Use instead of File.', required: false }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
    isolateVocals: Property.Checkbox({ displayName: 'Isolate Vocals', description: 'Return vocals, instrumental, and combined outputs when supported.', required: false }),
    pitchShift: Property.Number({ displayName: 'Pitch Shift', description: 'Range documented by Musicfy: -12 to 12.', required: false }),
    formantShift: Property.Number({ displayName: 'Formant Shift', description: 'Range documented by Musicfy: 0.1 to 2.0.', required: false }),
    backgroundPitchShift: Property.Number({ displayName: 'Background Pitch Shift', required: false }),
    backgroundFormantShift: Property.Number({ displayName: 'Background Formant Shift', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    requireAudioInput(props)
    const form = new FormData()
    appendFormValue(form, 'voice_id', props.voiceId)
    appendFormValue(form, 'file_url', props.fileUrl)
    appendFormValue(form, 'isolate_vocals', props.isolateVocals)
    appendFormValue(form, 'pitch_shift', props.pitchShift)
    appendFormValue(form, 'formant_shift', props.formantShift)
    appendFormValue(form, 'background_pitch_shift', props.backgroundPitchShift)
    appendFormValue(form, 'background_formant_shift', props.backgroundFormantShift)
    for (const [key, value] of Object.entries(jsonObject(props.additionalFields, 'Additional Fields'))) appendFormValue(form, key, value)
    if (props.file) await appendFile(form, props.file, props.filename)
    return musicfyRequest(context.auth, '/convert-voice', { method: 'POST', body: form })
  },
})

const generateMusic = createAction({
  name: 'generate_music',
  displayName: 'Generate Music',
  description: 'Generate instrumental music from a text prompt with Musicfy Text to Music AI.',
  requireAuth: true,
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    duration: Property.Number({ displayName: 'Duration Seconds', description: 'Musicfy documents a default of 15 seconds.', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return musicfyRequest(context.auth, '/generate-music', {
      method: 'POST',
      body: cleanObject({
        prompt: props.prompt,
        duration: props.duration,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const downloadAudioResult = createAction({
  name: 'download_audio_result',
  displayName: 'Download Audio Result',
  description: 'Download a short-lived Musicfy result URL and return base64 audio content.',
  requireAuth: false,
  props: {
    url: Property.ShortText({ displayName: 'Audio URL', required: true }),
    filename: Property.ShortText({ displayName: 'Filename', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return downloadAudio(props.url, props.filename)
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Musicfy API endpoint with the configured bearer token.',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /voices or /generate-music.', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }] },
    }),
    queryParams: Property.Json({ displayName: 'Query Params', required: false }),
    body: Property.Json({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET') as MusicfyMethod
    return musicfyRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.queryParams, 'Query Params'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'JSON Body'),
    })
  },
})

const newVoice = createTrigger({
  name: 'new_voice',
  displayName: 'New Voice',
  description: 'Triggers when a new voice appears in the Musicfy voice catalog for the selected voice types.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    voiceTypes: Property.ShortText({
      displayName: 'Voice Types',
      required: false,
      defaultValue: 'instrument, parody, royalty_free',
    }),
  },
  sampleData: {
    id: '72bc01b0-0b34-4d04-9217-3487d69185cc',
    artist: 'Example Voice',
    type: 'parody',
    usageScore: 0.1,
    trendingScore: 1.5,
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const voices = voicesArray(await musicfyRequest(context.auth, '/voices', { query: cleanObject({ voice_types: props.voiceTypes }) }))
    await context.store.put('seenVoiceIds', voices.map(stableVoiceId))
  },
  async onDisable(context) {
    await context.store.delete('seenVoiceIds')
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const voices = voicesArray(await musicfyRequest(context.auth, '/voices', { query: cleanObject({ voice_types: props.voiceTypes }) }))
    const previous = new Set(((await context.store.get('seenVoiceIds')) as string[] | null) ?? [])
    const current = voices.map(stableVoiceId)
    await context.store.put('seenVoiceIds', current)
    return voices.filter(voice => !previous.has(stableVoiceId(voice)))
  },
})

export const musicfy = createPiece({
  displayName: 'Musicfy',
  description: 'Convert voices, generate instrumental music, browse Musicfy voices, and download short-lived audio results.',
  minimumSupportedRelease: '0.36.1',
  logoUrl: 'https://weavz.io/integrations/musicfy.svg',
  authors: ['weavz'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Musicfy API token. Sent as Authorization: Bearer <token>.',
    required: true,
    validate: async ({ auth }) => {
      try {
        await musicfyRequest(auth, '/voices')
        return { valid: true }
      } catch (error) {
        return {
          valid: false,
          error: error instanceof Error ? error.message : 'Invalid Musicfy API token.',
        }
      }
    },
  }),
  actions: [
    listVoices,
    getVoice,
    convertVoice,
    generateMusic,
    downloadAudioResult,
    customApiCall,
  ],
  triggers: [
    newVoice,
  ],
})
