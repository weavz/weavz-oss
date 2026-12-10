import { Buffer } from 'node:buffer'
import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'

const BASE_URL = 'https://api.assemblyai.com'

type AssemblyAuthValue = string | {
  secret_text?: string
  apiKey?: string
  props?: AssemblyAuthValue
}

type RequestOptions = {
  method?: string
  body?: unknown
  query?: Record<string, unknown>
  headers?: Record<string, string>
  rawBody?: BodyInit
  responseType?: 'json' | 'text' | 'arrayBuffer'
}

function getApiKey(auth: unknown): string {
  const authObject = auth && typeof auth === 'object' ? auth as { props?: AssemblyAuthValue } : undefined
  const value = (authObject?.props ?? auth) as AssemblyAuthValue | undefined
  if (typeof value === 'string') return value
  const key = value?.secret_text ?? value?.apiKey
  if (!key) throw new Error('The AssemblyAI API key is required.')
  return key
}

function removeEmpty(value: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null || entry === '') continue
    if (Array.isArray(entry) && entry.length === 0) continue
    result[key] = entry
  }
  return result
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (!['{', '[', '"'].includes(trimmed[0]) && !/^-?\d/.test(trimmed)) return value
  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}

async function fileBytes(file: unknown): Promise<Uint8Array> {
  return (await resolveFileInput(file)).bytes
}

function appendQuery(path: string, query?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const entry of value) params.append(key, String(entry))
    } else {
      params.set(key, String(value))
    }
  }
  const qs = params.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function assemblyUrl(path: string, query?: Record<string, unknown>): string {
  if (path.startsWith('http')) {
    if (!path.startsWith(BASE_URL)) {
      throw new Error('Custom API calls must target the AssemblyAI API.')
    }
    return appendQuery(path, query)
  }
  return `${BASE_URL}${appendQuery(path, query)}`
}

async function assemblyRequest(auth: unknown, path: string, options: RequestOptions = {}) {
  const method = options.method ?? 'GET'
  const response = await fetch(assemblyUrl(path, options.query), {
    method,
    headers: {
      Authorization: getApiKey(auth),
      ...(options.rawBody ? {} : { 'Content-Type': 'application/json' }),
      ...options.headers,
    },
    body: options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
  })

  if (!response.ok) {
    const text = await response.text()
    throw new Error(`AssemblyAI API error (${response.status}): ${text || response.statusText}`)
  }

  if (options.responseType === 'text') return response.text()
  if (options.responseType === 'arrayBuffer') return response.arrayBuffer()
  const text = await response.text()
  return text ? JSON.parse(text) : {}
}

async function customAssemblyRequest(auth: unknown, path: string, options: RequestOptions & { failsafe?: boolean; timeout?: number; followRedirects?: boolean } = {}) {
  const method = options.method ?? 'GET'
  const controller = options.timeout ? new AbortController() : undefined
  const timeoutId = options.timeout ? setTimeout(() => controller?.abort(), options.timeout) : undefined
  try {
    const response = await fetch(assemblyUrl(path, options.query), {
      method,
      headers: {
        Authorization: getApiKey(auth),
        ...(options.rawBody ? {} : { 'Content-Type': 'application/json' }),
        ...options.headers,
      },
      body: options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
      signal: controller?.signal,
      redirect: options.followRedirects === false ? 'manual' : 'follow',
    })

    const headers = Object.fromEntries(response.headers.entries())
    const contentType = response.headers.get('content-type') || ''
    let body: unknown
    if (options.responseType === 'arrayBuffer') {
      body = toBase64(await response.arrayBuffer())
    } else {
      const text = await response.text()
      if (contentType.includes('application/json') && text) {
        try {
          body = JSON.parse(text)
        } catch {
          body = text
        }
      } else {
        body = text
      }
    }
    const result = { status: response.status, headers, body }
    if (!response.ok && !options.failsafe) {
      throw new Error(`AssemblyAI API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
    }
    return result
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

async function pollTranscript(auth: unknown, id: string, throwOnError: boolean) {
  const started = Date.now()
  const timeoutMs = 120_000
  while (true) {
    const transcript = await assemblyRequest(auth, `/v2/transcript/${id}`) as { status?: string; error?: string }
    if (transcript.status === 'completed') return transcript
    if (transcript.status === 'error') {
      if (throwOnError) throw new Error(transcript.error || 'AssemblyAI transcript failed')
      return transcript
    }
    if (Date.now() - started > timeoutMs) return transcript
    await new Promise(resolve => setTimeout(resolve, 3000))
  }
}

const assemblyaiAuth = PieceAuth.SecretText({
  displayName: 'API Key',
  required: true,
  description: 'You can retrieve your AssemblyAI API key within your AssemblyAI Account Settings.',
  async validate({ auth }) {
    if (!auth) return { valid: false, error: 'The AssemblyAI API key is required.' }
    try {
      await assemblyRequest(auth, '/v2/account')
      return { valid: true }
    } catch {
      return { valid: false, error: 'The AssemblyAI API key is invalid.' }
    }
  },
})

const transcriptIdProp = Property.ShortText({
  displayName: 'Transcript ID',
  required: true,
})

const requestIdProp = Property.ShortText({
  displayName: 'LeMUR request ID',
  description: 'The ID of the LeMUR request whose data you want to delete. This would be found in the response of the original request.',
  required: true,
})

const httpMethodProp = Property.StaticDropdown({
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
})

const uploadFileAction = createAction({
  name: 'uploadFile',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'Upload File',
  description: "Upload a media file to AssemblyAI's servers.",
  props: {
    file: Property.File({
      displayName: 'Audio File',
      description: 'The File or URL of the audio or video file.',
      required: true,
    }),
  },
  async run(context) {
    const { file } = context.propsValue as { file: unknown }
    return assemblyRequest(context.auth, '/v2/upload', {
      method: 'POST',
      rawBody: await fileBytes(file),
      headers: { 'Content-Type': 'application/octet-stream' },
    })
  },
})

const transcribeAction = createAction({
  name: 'transcribe',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'Transcribe',
  description: 'Transcribe an audio or video file using AssemblyAI.',
  props: {
    audio_url: Property.ShortText({ displayName: 'Audio URL', required: true, description: 'The URL of the audio or video file to transcribe.' }),
    language_code: Property.ShortText({ displayName: 'Language Code', required: false, description: 'Optional language code, such as en_us, en, es, fr, or de.' }),
    language_detection: Property.Checkbox({ displayName: 'Language Detection', required: false, defaultValue: false }),
    language_confidence_threshold: Property.Number({ displayName: 'Language Confidence Threshold', required: false }),
    speech_model: Property.StaticDropdown({
      displayName: 'Speech Model',
      required: false,
      options: { options: [
        { label: 'Best', value: 'best' },
        { label: 'Nano', value: 'nano' },
      ]},
    }),
    punctuate: Property.Checkbox({ displayName: 'Punctuate', required: false, defaultValue: true }),
    format_text: Property.Checkbox({ displayName: 'Format Text', required: false, defaultValue: true }),
    disfluencies: Property.Checkbox({ displayName: 'Include Disfluencies', required: false, defaultValue: false }),
    dual_channel: Property.Checkbox({ displayName: 'Dual Channel', required: false, defaultValue: false }),
    webhook_url: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    webhook_auth_header_name: Property.ShortText({ displayName: 'Webhook Auth Header Name', required: false }),
    webhook_auth_header_value: Property.ShortText({ displayName: 'Webhook Auth Header Value', required: false }),
    auto_highlights: Property.Checkbox({ displayName: 'Auto Highlights', required: false, defaultValue: false }),
    audio_start_from: Property.Number({ displayName: 'Audio Start From', required: false }),
    audio_end_at: Property.Number({ displayName: 'Audio End At', required: false }),
    word_boost: Property.Array({ displayName: 'Word Boost', required: false }),
    boost_param: Property.StaticDropdown({
      displayName: 'Boost Param',
      required: false,
      options: { options: [
        { label: 'Low', value: 'low' },
        { label: 'Default', value: 'default' },
        { label: 'High', value: 'high' },
      ]},
    }),
    filter_profanity: Property.Checkbox({ displayName: 'Filter Profanity', required: false, defaultValue: false }),
    redact_pii: Property.Checkbox({ displayName: 'Redact PII', required: false, defaultValue: false }),
    redact_pii_audio: Property.Checkbox({ displayName: 'Redact PII Audio', required: false, defaultValue: false }),
    redact_pii_audio_quality: Property.StaticDropdown({
      displayName: 'Redact PII Audio Quality',
      required: false,
      options: { options: [
        { label: 'MP3', value: 'mp3' },
        { label: 'WAV', value: 'wav' },
      ]},
    }),
    redact_pii_policies: Property.Array({ displayName: 'Redact PII Policies', required: false }),
    redact_pii_sub: Property.StaticDropdown({
      displayName: 'Redact PII Substitution',
      required: false,
      options: { options: [
        { label: 'Entity Name', value: 'entity_name' },
        { label: 'Hash', value: 'hash' },
      ]},
    }),
    speaker_labels: Property.Checkbox({ displayName: 'Speaker Labels', required: false, defaultValue: false }),
    speakers_expected: Property.Number({ displayName: 'Speakers Expected', required: false }),
    content_safety: Property.Checkbox({ displayName: 'Content Safety', required: false, defaultValue: false }),
    content_safety_confidence: Property.Number({ displayName: 'Content Safety Confidence', required: false }),
    iab_categories: Property.Checkbox({ displayName: 'IAB Categories', required: false, defaultValue: false }),
    custom_spelling: Property.Array({ displayName: 'Custom Spelling', required: false }),
    sentiment_analysis: Property.Checkbox({ displayName: 'Sentiment Analysis', required: false, defaultValue: false }),
    auto_chapters: Property.Checkbox({ displayName: 'Auto Chapters', required: false, defaultValue: false }),
    entity_detection: Property.Checkbox({ displayName: 'Entity Detection', required: false, defaultValue: false }),
    speech_threshold: Property.Number({ displayName: 'Speech Threshold', required: false }),
    summarization: Property.Checkbox({ displayName: 'Summarization', required: false, defaultValue: false }),
    summary_model: Property.ShortText({ displayName: 'Summary Model', required: false }),
    summary_type: Property.ShortText({ displayName: 'Summary Type', required: false }),
    custom_topics: Property.Checkbox({ displayName: 'Custom Topics', required: false, defaultValue: false }),
    topics: Property.Array({ displayName: 'Topics', required: false }),
    wait_until_ready: Property.Checkbox({
      displayName: 'Wait until transcript is ready',
      description: 'Wait until the transcript status is completed or error before moving on to the next step.',
      required: true,
      defaultValue: true,
    }),
    throw_on_error: Property.Checkbox({
      displayName: 'Throw if transcript status is error',
      description: 'If the transcript status is error, throw an error.',
      required: true,
      defaultValue: true,
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    if (props.wait_until_ready && props.webhook_url && String(props.webhook_url).trim()) {
      throw new Error('The "Wait until transcript is ready" and "Webhook URL" fields are mutually exclusive.')
    }
    if (props.wait_until_ready === true && props.redact_pii_audio === true) {
      throw new Error('The "Wait until transcript is ready" and "Redact PII audio" fields are mutually exclusive.')
    }
    const { wait_until_ready, throw_on_error, ...rest } = props
    const transcript = await assemblyRequest(context.auth, '/v2/transcript', {
      method: 'POST',
      body: removeEmpty(rest),
    }) as { id?: string }
    if (wait_until_ready && transcript.id) {
      return pollTranscript(context.auth, transcript.id, throw_on_error !== false)
    }
    return transcript
  },
})

function simpleGetAction(name: string, displayName: string, description: string, path: (id: string) => string) {
  return createAction({
    name,
    auth: assemblyaiAuth,
    requireAuth: true,
    displayName,
    description,
    props: { id: transcriptIdProp },
    async run(context) {
      const { id } = context.propsValue as { id: string }
      return assemblyRequest(context.auth, path(id))
    },
  })
}

const getTranscriptAction = simpleGetAction('getTranscript', 'Get Transcript', 'Retrieves a transcript by its ID.', id => `/v2/transcript/${id}`)
const getSentencesAction = simpleGetAction('getTranscriptSentences', 'Get Transcript Sentences', 'Retrieve the sentences of the transcript by its ID.', id => `/v2/transcript/${id}/sentences`)
const getParagraphsAction = simpleGetAction('getTranscriptParagraphs', 'Get Transcript Paragraphs', 'Retrieve the paragraphs of the transcript by its ID.', id => `/v2/transcript/${id}/paragraphs`)

const getSubtitlesAction = createAction({
  name: 'getSubtitles',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'Get Transcript Subtitles',
  description: 'Export the transcript as SRT or VTT subtitles.',
  props: {
    id: transcriptIdProp,
    format: Property.StaticDropdown({
      displayName: 'Subtitles Format',
      required: true,
      defaultValue: 'srt',
      options: { options: [
        { label: 'SRT', value: 'srt' },
        { label: 'VTT', value: 'vtt' },
      ]},
    }),
    chars_per_caption: Property.Number({
      displayName: 'Number of Characters per Caption',
      description: 'The maximum number of characters per caption',
      required: false,
    }),
  },
  async run(context) {
    const { id, format, chars_per_caption } = context.propsValue as { id: string; format: string; chars_per_caption?: number }
    return assemblyRequest(context.auth, `/v2/transcript/${id}/${format}`, {
      responseType: 'text',
      query: chars_per_caption ? { chars_per_caption } : undefined,
    })
  },
})

const getRedactedAudioAction = createAction({
  name: 'getRedactedAudio',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'Get Transcript Redacted Audio',
  description: 'Get the result of the redacted audio model.',
  props: {
    id: transcriptIdProp,
    download_file: Property.Checkbox({ displayName: 'Download file?', required: true, defaultValue: false }),
    download_file_name: Property.ShortText({
      displayName: 'Download File Name',
      description: 'The desired file name for storing in Weavz. Make sure the file extension is correct.',
      required: true,
      defaultValue: 'redacted-audio.mp3',
    }),
  },
  async run(context) {
    const { id, download_file, download_file_name } = context.propsValue as { id: string; download_file?: boolean; download_file_name: string }
    const result = await assemblyRequest(context.auth, `/v2/transcript/${id}/redacted-audio`) as { status?: string; redacted_audio_url?: string }
    if (!download_file || result.status !== 'redacted_audio_ready' || !result.redacted_audio_url) return result
    const response = await fetch(result.redacted_audio_url)
    if (!response.ok) throw new Error(`Failed to fetch redacted audio: ${response.statusText}`)
    const file = await context.files.write({
      fileName: download_file_name,
      data: Buffer.from(await response.arrayBuffer()),
    })
    return { ...result, file }
  },
})

const wordSearchAction = createAction({
  name: 'wordSearch',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'Search words in transcript',
  description: 'Search through the transcript for keywords. You can search for individual words, numbers, or phrases containing up to five words or numbers.',
  props: {
    id: transcriptIdProp,
    words: Property.Array({ displayName: 'Words', required: true, description: 'Keywords to search for' }),
  },
  async run(context) {
    const { id, words } = context.propsValue as { id: string; words: string[] }
    return assemblyRequest(context.auth, `/v2/transcript/${id}/word-search`, {
      query: { words: words.join(',') },
    })
  },
})

const listTranscriptsAction = createAction({
  name: 'listTranscripts',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'List transcripts',
  description: 'Retrieve a list of transcripts you created. Transcripts are sorted from newest to oldest.',
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, description: 'Maximum amount of transcripts to retrieve' }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: false,
      description: 'Filter by transcript status',
      options: { options: [
        { label: 'Queued', value: 'queued' },
        { label: 'Processing', value: 'processing' },
        { label: 'Completed', value: 'completed' },
        { label: 'Error', value: 'error' },
      ]},
    }),
    created_on: Property.DateTime({ displayName: 'Created On', required: false, description: 'Only get transcripts created on this date' }),
    before_id: Property.ShortText({ displayName: 'Before ID', required: false, description: 'Get transcripts that were created before this transcript ID' }),
    after_id: Property.ShortText({ displayName: 'After ID', required: false, description: 'Get transcripts that were created after this transcript ID' }),
    throttled_only: Property.Checkbox({ displayName: 'Throttled Only', required: false, description: 'Only get throttled transcripts, overrides the status filter', defaultValue: false }),
  },
  async run(context) {
    return assemblyRequest(context.auth, '/v2/transcript', {
      query: removeEmpty(context.propsValue as Record<string, unknown>),
    })
  },
})

const deleteTranscriptAction = createAction({
  name: 'deleteTranscript',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'Delete transcript',
  description: 'Remove the data from the transcript and mark it as deleted.',
  props: { id: transcriptIdProp },
  async run(context) {
    const { id } = context.propsValue as { id: string }
    return assemblyRequest(context.auth, `/v2/transcript/${id}`, { method: 'DELETE' })
  },
})

const lemurTaskAction = createAction({
  name: 'lemurTask',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'Run a Task using LeMUR',
  description: 'Use the LeMUR task endpoint to input your own LLM prompt.',
  props: {
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    transcript_ids: Property.Array({ displayName: 'Transcript IDs', required: false }),
    input_text: Property.LongText({ displayName: 'Input Text', required: false }),
    context: Property.LongText({ displayName: 'Context', required: false }),
    final_model: Property.ShortText({ displayName: 'Final Model', required: false }),
    max_output_size: Property.Number({ displayName: 'Max Output Size', required: false }),
    temperature: Property.Number({ displayName: 'Temperature', required: false }),
  },
  async run(context) {
    const props = removeEmpty(context.propsValue as Record<string, unknown>)
    return assemblyRequest(context.auth, '/lemur/v3/generate/task', {
      method: 'POST',
      body: props,
    })
  },
})

const getLemurResponseAction = createAction({
  name: 'getLemurResponse',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'Retrieve LeMUR response',
  description: 'Retrieve a LeMUR response that was previously generated.',
  props: { request_id: requestIdProp },
  async run(context) {
    const { request_id } = context.propsValue as { request_id: string }
    return assemblyRequest(context.auth, `/lemur/v3/${request_id}`)
  },
})

const purgeLemurRequestDataAction = createAction({
  name: 'purgeLemurRequestData',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'Purge LeMUR request data',
  description: 'Delete the data for a previously submitted LeMUR request.',
  props: { request_id: requestIdProp },
  async run(context) {
    const { request_id } = context.propsValue as { request_id: string }
    return assemblyRequest(context.auth, `/lemur/v3/${request_id}`, { method: 'DELETE' })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  auth: assemblyaiAuth,
  requireAuth: true,
  displayName: 'Custom API Call',
  description: 'Make a custom API call to AssemblyAI.',
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true, defaultValue: '/v2/account' }),
    method: httpMethodProp,
    headers: Property.Object({ displayName: 'Headers', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body_type: Property.StaticDropdown({
      displayName: 'Body Type',
      required: false,
      defaultValue: 'json',
      options: { options: [
        { label: 'JSON', value: 'json' },
        { label: 'Raw', value: 'raw' },
        { label: 'None', value: 'none' },
      ]},
    }),
    body: Property.Json({ displayName: 'Body', required: false }),
    response_is_binary: Property.Checkbox({ displayName: 'Response is Binary?', required: false, defaultValue: false }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false, defaultValue: false }),
    timeout: Property.Number({ displayName: 'Timeout', required: false }),
    followRedirects: Property.Checkbox({ displayName: 'Follow Redirects', required: false, defaultValue: true }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, unknown>
    const url = String(props.url || '/')
    const path = url.startsWith('http') ? url.replace(BASE_URL, '') : url
    const method = String(props.method || 'GET')
    const headers = (props.headers && typeof props.headers === 'object' ? props.headers : {}) as Record<string, string>
    const query = (props.queryParams && typeof props.queryParams === 'object' ? props.queryParams : {}) as Record<string, unknown>
    const body = props.body_type === 'none' ? undefined : parseMaybeJson(props.body)
    try {
      return customAssemblyRequest(context.auth, path, {
        method,
        headers,
        query,
        body,
        responseType: props.response_is_binary ? 'arrayBuffer' : 'json',
        failsafe: props.failsafe === true,
        timeout: typeof props.timeout === 'number' ? props.timeout : undefined,
        followRedirects: props.followRedirects !== false,
      })
    } catch (error) {
      if (props.failsafe) return { success: false, error: error instanceof Error ? error.message : String(error) }
      throw error
    }
  },
})

export const assemblyai = createPiece({
  displayName: 'AssemblyAI',
  description: "Transcribe and extract data from audio using AssemblyAI's Speech AI.",
  logoUrl: 'https://cdn.activepieces.com/pieces/assemblyai.png',
  minimumSupportedRelease: '0.30.0',
  authors: ['AssemblyAI'],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: assemblyaiAuth,
  actions: [
    uploadFileAction,
    transcribeAction,
    getTranscriptAction,
    getSentencesAction,
    getParagraphsAction,
    getSubtitlesAction,
    getRedactedAudioAction,
    wordSearchAction,
    listTranscriptsAction,
    deleteTranscriptAction,
    lemurTaskAction,
    getLemurResponseAction,
    purgeLemurRequestDataAction,
    customApiCallAction,
  ],
  triggers: [],
})
