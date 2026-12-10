import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.murf.ai'

type JsonRecord = Record<string, unknown>
type MurfMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type MurfAuth = {
  apiKey: string
  dubApiKey?: string
}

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

function jsonArray(value: unknown, label: string): unknown[] {
  const parsed = jsonValue(value, label)
  if (parsed === undefined) return []
  if (!Array.isArray(parsed)) throw new Error(`${label} must be a JSON array.`)
  return parsed
}

function stringArray(value: unknown, label: string, required = false): string[] {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`${label} is required.`)
    return []
  }
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) {
      if (required) throw new Error(`${label} is required.`)
      return []
    }
    if (trimmed.startsWith('[')) return jsonArray(trimmed, label).map(item => String(item).trim()).filter(Boolean)
    return trimmed.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a comma-separated string or JSON array.`)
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

function murfAuth(auth: unknown): MurfAuth {
  return customAuthPropsWithLegacySecret<MurfAuth>(auth, secret => ({ apiKey: secret, dubApiKey: secret }), 'Murf authentication')
}

function murfApiKey(auth: unknown, useDubApiKey = false): string {
  const credentials = murfAuth(auth)
  const key = useDubApiKey ? credentials.dubApiKey || credentials.apiKey : credentials.apiKey
  if (!key || !key.trim()) throw new Error(useDubApiKey ? 'Murf Dub API key or Murf API key is required.' : 'Murf API key is required.')
  return key.trim()
}

function usesDubApi(path: string): boolean {
  return path.startsWith('/v1/murfdub') || path.startsWith(`${BASE_URL}/v1/murfdub`)
}

function requestUrl(path: string, query?: JsonRecord): URL {
  const trimmed = path.trim()
  if (!trimmed) throw new Error('Murf API path is required.')
  if (/^https?:\/\//i.test(trimmed) && !trimmed.startsWith(BASE_URL)) throw new Error(`Murf API path must be relative to ${BASE_URL}.`)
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

async function murfRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: MurfMethod; query?: JsonRecord; body?: JsonRecord | FormData } = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const body = options.body
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const response = await fetch(requestUrl(path, options.query).toString(), {
    method,
    headers: {
      'api-key': murfApiKey(auth, usesDubApi(path)),
      Accept: 'application/json',
      ...(body !== undefined && method !== 'GET' && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined || method === 'GET' ? undefined : isForm ? body : JSON.stringify(body),
  })
  const text = await response.text()
  const parsed = parseJson(text)
  if (!response.ok) throw new Error(`Murf API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  return (response.status === 204 ? { success: true } : parsed) as T
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function streamEndpoint(value: unknown): string {
  if (value === undefined || value === null || value === '') return `${BASE_URL}/v1/speech/stream`
  const raw = String(value).trim()
  const url = new URL(raw)
  if (url.protocol !== 'https:' || !url.hostname.endsWith('api.murf.ai') || url.pathname !== '/v1/speech/stream') {
    throw new Error('Stream endpoint must be a Murf HTTPS endpoint ending in /v1/speech/stream.')
  }
  return url.toString()
}

async function murfBinaryRequest(auth: unknown, endpoint: string, body: JsonRecord): Promise<JsonRecord> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'api-key': murfApiKey(auth),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Murf streaming API error (${response.status}): ${error}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  const mimeType = response.headers.get('content-type') || 'audio/mpeg'
  const base64 = bytesToBase64(bytes)
  return {
    mimeType,
    byteLength: bytes.byteLength,
    base64,
    dataUri: `data:${mimeType};base64,${base64}`,
  }
}

async function appendFile(form: FormData, field: string, file: unknown, filename?: string, defaultFilename = 'murf-upload'): Promise<void> {
  const resolved = await resolveFileInput(file, { defaultFilename: filename || defaultFilename })
  const bytes = resolved.bytes
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  form.append(field, new Blob([buffer], { type: resolved.mimeType }), filename || resolved.filename || defaultFilename)
}

function appendFormValue(form: FormData, field: string, value: unknown, label: string): void {
  if (value === undefined || value === null || value === '') return
  const arrayValue = Array.isArray(value) || (typeof value === 'string' && value.trim().startsWith('[')) ? stringArray(value, label) : null
  if (arrayValue) {
    for (const item of arrayValue) form.append(field, item)
    return
  }
  form.append(field, typeof value === 'boolean' ? String(value) : String(value))
}

function ensureMediaInput(props: JsonRecord): void {
  if (props.file && props.fileUrl) throw new Error('Provide either File or File URL, not both.')
  if (!props.file && !props.fileUrl) throw new Error('Provide File or File URL.')
}

function statusOf(value: unknown): string {
  return isRecord(value) ? String(value.status ?? '').toUpperCase() : ''
}

function projectList(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter(isRecord)
  if (!isRecord(value)) return []
  const projects = value.projects
  return Array.isArray(projects) ? projects.filter(isRecord) : []
}

function stableProjectId(value: JsonRecord): string {
  return String(value.project_id ?? value.id ?? value.name ?? JSON.stringify(value))
}

const additionalFieldsProp = Property.Json({
  displayName: 'Additional Fields',
  description: 'Optional extra request fields from Murf API docs.',
  required: false,
})

const additionalQueryProp = Property.Json({
  displayName: 'Additional Query Params',
  description: 'Optional extra query parameters.',
  required: false,
})

const targetLocalesProp = Property.Array({
  displayName: 'Target Locales',
  description: 'Destination locale codes such as fr_FR or es_ES.',
  required: true,
})

const priorityProp = Property.StaticDropdown({
  displayName: 'Priority',
  required: false,
  options: {
    options: [
      { label: 'Low', value: 'LOW' },
      { label: 'Normal', value: 'NORMAL' },
      { label: 'High', value: 'HIGH' },
    ],
  },
})

const listVoices = createAction({
  name: 'list_voices',
  displayName: 'List Voices',
  description: 'List current Murf voices and styles, optionally filtered by model.',
  requireAuth: true,
  props: {
    model: Property.ShortText({
      displayName: 'Model',
      description: 'Optional model filter. Murf currently documents falcon-2 and gen2; leave blank to retrieve the provider default catalog.',
      required: false,
    }),
    additionalQueryParams: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return murfRequest(context.auth, '/v1/speech/voices', {
      query: cleanObject({
        model: props.model,
        ...jsonObject(props.additionalQueryParams, 'Additional Query Params'),
      }),
    })
  },
})

const synthesizeSpeech = createAction({
  name: 'synthesize_speech',
  displayName: 'Synthesize Speech',
  description: 'Generate speech audio from text using a Murf voice.',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', required: true }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', description: 'Use List Voices to load current voice IDs.', required: true }),
    locale: Property.ShortText({ displayName: 'Locale', required: false }),
    format: Property.ShortText({ displayName: 'Format', description: 'Output format such as MP3, WAV, FLAC, ALAW, ULAW, PCM, or OGG.', required: false }),
    modelVersion: Property.ShortText({ displayName: 'Model Version', description: 'Optional Murf model version. Leave blank to use the provider default.', required: false }),
    channelType: Property.ShortText({ displayName: 'Channel Type', required: false }),
    audioDuration: Property.Number({ displayName: 'Audio Duration Seconds', required: false }),
    pitch: Property.Number({ displayName: 'Pitch', required: false }),
    rate: Property.Number({ displayName: 'Rate', required: false }),
    sampleRate: Property.Number({ displayName: 'Sample Rate', description: 'For example 8000, 24000, 44100, or 48000.', required: false }),
    style: Property.ShortText({ displayName: 'Style', description: 'Use List Voices to inspect styles supported by the selected voice.', required: false }),
    variation: Property.Number({ displayName: 'Variation', required: false }),
    encodeAsBase64: Property.Checkbox({ displayName: 'Encode Audio As Base64', required: false }),
    wordDurationsAsOriginalText: Property.Checkbox({ displayName: 'Word Durations As Original Text', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return murfRequest(context.auth, '/v1/speech/generate', {
      method: 'POST',
      body: cleanObject({
        text: props.text,
        voiceId: props.voiceId,
        locale: props.locale,
        format: props.format,
        modelVersion: props.modelVersion,
        channelType: props.channelType,
        audioDuration: props.audioDuration,
        pitch: props.pitch,
        rate: props.rate,
        sampleRate: props.sampleRate,
        style: props.style,
        variation: props.variation,
        encodeAsBase64: props.encodeAsBase64,
        wordDurationsAsOriginalText: props.wordDurationsAsOriginalText,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const streamSpeech = createAction({
  name: 'stream_speech',
  displayName: 'Stream Speech',
  description: 'Call Murf low-latency speech streaming and return the collected audio as base64.',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', required: true }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: true }),
    model: Property.ShortText({ displayName: 'Model', description: 'Optional Murf streaming model. Leave blank to use the provider default.', required: false }),
    locale: Property.ShortText({ displayName: 'Locale', required: false }),
    format: Property.ShortText({ displayName: 'Format', required: false }),
    multiNativeLocale: Property.ShortText({ displayName: 'Multi Native Locale', required: false }),
    pitch: Property.Number({ displayName: 'Pitch', required: false }),
    rate: Property.Number({ displayName: 'Rate', required: false }),
    sampleRate: Property.Number({ displayName: 'Sample Rate', required: false }),
    style: Property.ShortText({ displayName: 'Style', required: false }),
    variation: Property.Number({ displayName: 'Variation', required: false }),
    streamEndpoint: Property.ShortText({
      displayName: 'Stream Endpoint',
      description: 'Optional Murf regional stream endpoint such as https://global.api.murf.ai/v1/speech/stream.',
      required: false,
    }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return murfBinaryRequest(context.auth, streamEndpoint(props.streamEndpoint), cleanObject({
      text: props.text,
      voiceId: props.voiceId,
      model: props.model,
      locale: props.locale,
      format: props.format,
      multiNativeLocale: props.multiNativeLocale,
      pitch: props.pitch,
      rate: props.rate,
      sampleRate: props.sampleRate,
      style: props.style,
      variation: props.variation,
      ...jsonObject(props.additionalFields, 'Additional Fields'),
    }))
  },
})

const translateText = createAction({
  name: 'translate_text',
  displayName: 'Translate Text',
  description: 'Translate one or more text strings using Murf Translation.',
  requireAuth: true,
  props: {
    targetLanguage: Property.ShortText({ displayName: 'Target Language', description: 'Target language code such as es-ES.', required: true }),
    texts: Property.Array({ displayName: 'Texts', required: true }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return murfRequest(context.auth, '/v1/text/translate', {
      method: 'POST',
      body: cleanObject({
        targetLanguage: props.targetLanguage,
        texts: stringArray(props.texts, 'Texts', true),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const generateAuthToken = createAction({
  name: 'generate_auth_token',
  displayName: 'Generate Auth Token',
  description: 'Generate a Murf auth token for client-side Murf workflows.',
  requireAuth: true,
  props: {},
  async run(context) {
    return murfRequest(context.auth, '/v1/auth/token')
  },
})

const convertVoice = createAction({
  name: 'convert_voice',
  displayName: 'Convert Voice',
  description: 'Transform an uploaded or hosted audio file into a selected Murf voice.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: false }),
    fileUrl: Property.ShortText({ displayName: 'File URL', required: false }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', description: 'Use List Voices to find current voice IDs.', required: true }),
    audioDuration: Property.Number({ displayName: 'Audio Duration Seconds', required: false }),
    channelType: Property.ShortText({ displayName: 'Channel Type', required: false }),
    encodeOutputAsBase64: Property.Checkbox({ displayName: 'Encode Output As Base64', required: false }),
    format: Property.ShortText({ displayName: 'Format', required: false }),
    multiNativeLocale: Property.ShortText({ displayName: 'Multi Native Locale', required: false }),
    pitch: Property.Number({ displayName: 'Pitch', required: false }),
    rate: Property.Number({ displayName: 'Rate', required: false }),
    retainAccent: Property.Checkbox({ displayName: 'Retain Accent', required: false }),
    retainProsody: Property.Checkbox({ displayName: 'Retain Prosody', required: false }),
    returnTranscription: Property.Checkbox({ displayName: 'Return Transcription', required: false }),
    sampleRate: Property.Number({ displayName: 'Sample Rate', required: false }),
    style: Property.ShortText({ displayName: 'Style', required: false }),
    transcription: Property.LongText({ displayName: 'Transcription', required: false }),
    variation: Property.Number({ displayName: 'Variation', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    ensureMediaInput(props)
    const form = new FormData()
    if (props.file) await appendFile(form, 'file', props.file, typeof props.fileName === 'string' ? props.fileName : undefined, 'murf-voice-changer-audio')
    appendFormValue(form, 'file_url', props.fileUrl, 'File URL')
    appendFormValue(form, 'voice_id', props.voiceId, 'Voice ID')
    appendFormValue(form, 'audio_duration', props.audioDuration, 'Audio Duration Seconds')
    appendFormValue(form, 'channel_type', props.channelType, 'Channel Type')
    appendFormValue(form, 'encode_output_as_base64', props.encodeOutputAsBase64, 'Encode Output As Base64')
    appendFormValue(form, 'format', props.format, 'Format')
    appendFormValue(form, 'multi_native_locale', props.multiNativeLocale, 'Multi Native Locale')
    appendFormValue(form, 'pitch', props.pitch, 'Pitch')
    appendFormValue(form, 'rate', props.rate, 'Rate')
    appendFormValue(form, 'retain_accent', props.retainAccent, 'Retain Accent')
    appendFormValue(form, 'retain_prosody', props.retainProsody, 'Retain Prosody')
    appendFormValue(form, 'return_transcription', props.returnTranscription, 'Return Transcription')
    appendFormValue(form, 'sample_rate', props.sampleRate, 'Sample Rate')
    appendFormValue(form, 'style', props.style, 'Style')
    appendFormValue(form, 'transcription', props.transcription, 'Transcription')
    appendFormValue(form, 'variation', props.variation, 'Variation')
    for (const [key, value] of Object.entries(jsonObject(props.additionalFields, 'Additional Fields'))) appendFormValue(form, key, value, key)
    return murfRequest(context.auth, '/v1/voice-changer/convert', { method: 'POST', body: form })
  },
})

const listSourceLanguages = createAction({
  name: 'list_source_languages',
  displayName: 'List Source Languages',
  description: 'List source locales supported by Murf Dubbing.',
  requireAuth: true,
  props: {},
  async run(context) {
    return murfRequest(context.auth, '/v1/murfdub/list-source-languages')
  },
})

const listDestinationLanguages = createAction({
  name: 'list_destination_languages',
  displayName: 'List Destination Languages',
  description: 'List destination locales supported by Murf Dubbing.',
  requireAuth: true,
  props: {},
  async run(context) {
    return murfRequest(context.auth, '/v1/murfdub/list-destination-languages')
  },
})

const createDubbingProject = createAction({
  name: 'create_dubbing_project',
  displayName: 'Create Dubbing Project',
  description: 'Create a reusable Murf dubbing project with target locales.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', required: true }),
    dubbingType: Property.StaticDropdown({
      displayName: 'Dubbing Type',
      required: true,
      options: {
        options: [
          { label: 'Automated', value: 'AUTOMATED' },
          { label: 'QA', value: 'QA' },
        ],
      },
    }),
    targetLocales: targetLocalesProp,
    sourceLocale: Property.ShortText({ displayName: 'Source Locale', required: false }),
    description: Property.LongText({ displayName: 'Description', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return murfRequest(context.auth, '/v1/murfdub/projects/create', {
      method: 'POST',
      body: cleanObject({
        name: props.name,
        dubbing_type: props.dubbingType,
        target_locales: stringArray(props.targetLocales, 'Target Locales', true),
        source_locale: props.sourceLocale,
        description: props.description,
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const listDubbingProjects = createAction({
  name: 'list_dubbing_projects',
  displayName: 'List Dubbing Projects',
  description: 'List Murf dubbing projects with pagination.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false }),
    next: Property.ShortText({ displayName: 'Next Page Token', required: false }),
    additionalQueryParams: additionalQueryProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return murfRequest(context.auth, '/v1/murfdub/projects/list', {
      query: cleanObject({
        limit: props.limit,
        next: props.next,
        ...jsonObject(props.additionalQueryParams, 'Additional Query Params'),
      }),
    })
  },
})

const updateDubbingProject = createAction({
  name: 'update_dubbing_project',
  displayName: 'Update Dubbing Project',
  description: 'Update target locales for a Murf dubbing project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    targetLocales: targetLocalesProp,
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return murfRequest(context.auth, `/v1/murfdub/projects/${encodeURIComponent(String(props.projectId))}/update`, {
      method: 'PUT',
      body: cleanObject({
        target_locales: stringArray(props.targetLocales, 'Target Locales', true),
        ...jsonObject(props.additionalFields, 'Additional Fields'),
      }),
    })
  },
})

const createDubbingJob = createAction({
  name: 'create_dubbing_job',
  displayName: 'Create Dubbing Job',
  description: 'Create a transient Murf dubbing job from an uploaded or hosted media file.',
  requireAuth: true,
  props: {
    file: Property.File({ displayName: 'File', required: false }),
    fileUrl: Property.ShortText({ displayName: 'File URL', required: false }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    targetLocales: targetLocalesProp,
    sourceLocale: Property.ShortText({ displayName: 'Source Locale', required: false }),
    priority: priorityProp,
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    webhookSecret: Property.ShortText({ displayName: 'Webhook Secret', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    ensureMediaInput(props)
    const form = new FormData()
    if (props.file) await appendFile(form, 'file', props.file, typeof props.fileName === 'string' ? props.fileName : undefined, 'murf-dubbing-media')
    appendFormValue(form, 'file_url', props.fileUrl, 'File URL')
    appendFormValue(form, 'target_locales', stringArray(props.targetLocales, 'Target Locales', true), 'Target Locales')
    appendFormValue(form, 'source_locale', props.sourceLocale, 'Source Locale')
    appendFormValue(form, 'webhook_url', props.webhookUrl, 'Webhook URL')
    appendFormValue(form, 'webhook_secret', props.webhookSecret, 'Webhook Secret')
    appendFormValue(form, 'file_name', props.fileName, 'File Name')
    appendFormValue(form, 'priority', props.priority, 'Priority')
    for (const [key, value] of Object.entries(jsonObject(props.additionalFields, 'Additional Fields'))) appendFormValue(form, key, value, key)
    return murfRequest(context.auth, '/v1/murfdub/jobs/create', { method: 'POST', body: form })
  },
})

const createDubbingJobForProject = createAction({
  name: 'create_dubbing_job_for_project',
  displayName: 'Create Dubbing Job For Project',
  description: 'Create a Murf dubbing job under an existing dubbing project.',
  requireAuth: true,
  props: {
    projectId: Property.ShortText({ displayName: 'Project ID', required: true }),
    file: Property.File({ displayName: 'File', required: false }),
    fileUrl: Property.ShortText({ displayName: 'File URL', required: false }),
    fileName: Property.ShortText({ displayName: 'File Name', required: false }),
    priority: priorityProp,
    webhookUrl: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    webhookSecret: Property.ShortText({ displayName: 'Webhook Secret', required: false }),
    additionalFields: additionalFieldsProp,
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    ensureMediaInput(props)
    const form = new FormData()
    if (props.file) await appendFile(form, 'file', props.file, typeof props.fileName === 'string' ? props.fileName : undefined, 'murf-dubbing-media')
    appendFormValue(form, 'file_url', props.fileUrl, 'File URL')
    appendFormValue(form, 'project_id', props.projectId, 'Project ID')
    appendFormValue(form, 'webhook_url', props.webhookUrl, 'Webhook URL')
    appendFormValue(form, 'webhook_secret', props.webhookSecret, 'Webhook Secret')
    appendFormValue(form, 'file_name', props.fileName, 'File Name')
    appendFormValue(form, 'priority', props.priority, 'Priority')
    for (const [key, value] of Object.entries(jsonObject(props.additionalFields, 'Additional Fields'))) appendFormValue(form, key, value, key)
    return murfRequest(context.auth, '/v1/murfdub/jobs/create-with-project-id', { method: 'POST', body: form })
  },
})

const getDubbingJobStatus = createAction({
  name: 'get_dubbing_job_status',
  displayName: 'Get Dubbing Job Status',
  description: 'Retrieve status, credits, download URLs, and error details for a Murf dubbing job.',
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    return murfRequest(context.auth, `/v1/murfdub/jobs/${encodeURIComponent(String(props.jobId))}/status`)
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Call a Murf API endpoint under https://api.murf.ai.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /v1/speech/voices.', required: true }),
    queryParams: additionalQueryProp,
    body: Property.Json({ displayName: 'JSON Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonRecord
    const method = String(props.method || 'GET') as MurfMethod
    return murfRequest(context.auth, String(props.path), {
      method,
      query: jsonObject(props.queryParams, 'Query Params'),
      body: method === 'GET' ? undefined : jsonObject(props.body, 'JSON Body'),
    })
  },
})

const newDubbingProject = createTrigger({
  name: 'new_dubbing_project',
  displayName: 'New Dubbing Project',
  description: 'Triggers when a new Murf dubbing project appears in the project list.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Projects To Check', description: 'Defaults to 50.', required: false }),
  },
  sampleData: {
    project_id: 'P01743659288722XYZAB',
    name: 'Marketing localization',
    dubbing_type: 'AUTOMATED',
    target_locales: ['es_ES'],
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const response = await murfRequest(context.auth, '/v1/murfdub/projects/list', { query: cleanObject({ limit: props.limit || 50 }) })
    await context.store.put('seenProjectIds', projectList(response).map(stableProjectId))
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonRecord
    const seen = new Set(((await context.store.get('seenProjectIds')) as string[] | null) ?? [])
    const response = await murfRequest(context.auth, '/v1/murfdub/projects/list', { query: cleanObject({ limit: props.limit || 50 }) })
    const projects = projectList(response)
    const fresh = projects.filter(project => !seen.has(stableProjectId(project)))
    await context.store.put('seenProjectIds', projects.map(stableProjectId))
    return fresh
  },
})

const dubbingJobStatusChanged = createTrigger({
  name: 'dubbing_job_status_changed',
  displayName: 'Dubbing Job Status Changed',
  description: 'Triggers when a selected Murf dubbing job changes status.',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
  },
  sampleData: {
    job_id: 'DJP01743659288722XYZAB_l15a06b9UQ',
    previousStatus: 'IN_PROGRESS',
    status: 'COMPLETED',
  },
  async onEnable(context) {
    const props = context.propsValue as JsonRecord
    const response = await murfRequest(context.auth, `/v1/murfdub/jobs/${encodeURIComponent(String(props.jobId))}/status`)
    await context.store.put('lastStatus', statusOf(response))
  },
  async onDisable() {},
  async run(context) {
    const props = context.propsValue as JsonRecord
    const previousStatus = ((await context.store.get('lastStatus')) as string | null) ?? ''
    const response = await murfRequest(context.auth, `/v1/murfdub/jobs/${encodeURIComponent(String(props.jobId))}/status`)
    const currentStatus = statusOf(response)
    await context.store.put('lastStatus', currentStatus)
    if (!currentStatus || currentStatus === previousStatus) return []
    return [{ ...(isRecord(response) ? response : { response }), previousStatus }]
  },
})

function terminalJobTrigger(name: string, displayName: string, description: string, statuses: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.POLLING,
    requireAuth: true,
    props: {
      jobId: Property.ShortText({ displayName: 'Job ID', required: true }),
    },
    sampleData: {
      job_id: 'DJP01743659288722XYZAB_l15a06b9UQ',
      status: statuses[0],
    },
    async onEnable(context) {
      await context.store.put('delivered', false)
    },
    async onDisable() {},
    async run(context) {
      const delivered = Boolean(await context.store.get('delivered'))
      if (delivered) return []
      const props = context.propsValue as JsonRecord
      const response = await murfRequest(context.auth, `/v1/murfdub/jobs/${encodeURIComponent(String(props.jobId))}/status`)
      if (!statuses.includes(statusOf(response))) return []
      await context.store.put('delivered', true)
      return [response]
    },
  })
}

const dubbingJobCompleted = terminalJobTrigger(
  'dubbing_job_completed',
  'Dubbing Job Completed',
  'Triggers when a selected Murf dubbing job completes or partially completes.',
  ['COMPLETED', 'PARTIALLY_COMPLETED'],
)

const dubbingJobFailed = terminalJobTrigger(
  'dubbing_job_failed',
  'Dubbing Job Failed',
  'Triggers when a selected Murf dubbing job fails.',
  ['FAILED'],
)

export const murf = createPiece({
  displayName: 'Murf',
  description: 'Generate speech, convert voices, translate text, and automate Murf dubbing projects and jobs.',
  logoUrl: 'https://weavz.io/integrations/murf.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.CustomAuth({
    displayName: 'Murf API Keys',
    description: 'Murf API key plus optional separate MurfDub API key.',
    required: true,
    props: {
      apiKey: PieceAuth.SecretText({
        displayName: 'Murf API Key',
        description: 'API key for Murf Text to Speech, Voice Changer, Translation, and auth-token APIs.',
        required: true,
      }),
      dubApiKey: PieceAuth.SecretText({
        displayName: 'MurfDub API Key',
        description: 'Optional separate Dub API key from dub.murf.ai. Leave blank to reuse the Murf API key.',
        required: false,
      }),
    },
  }),
  actions: [
    listVoices,
    synthesizeSpeech,
    streamSpeech,
    translateText,
    generateAuthToken,
    convertVoice,
    listSourceLanguages,
    listDestinationLanguages,
    createDubbingProject,
    listDubbingProjects,
    updateDubbingProject,
    createDubbingJob,
    createDubbingJobForProject,
    getDubbingJobStatus,
    customApiCall,
  ],
  triggers: [
    newDubbingProject,
    dubbingJobStatusChanged,
    dubbingJobCompleted,
    dubbingJobFailed,
  ],
})
