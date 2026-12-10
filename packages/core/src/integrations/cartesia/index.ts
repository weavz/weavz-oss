import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.cartesia.ai'
const DEFAULT_VERSION = '2026-03-01'

function cartesiaKey(auth: unknown): string {
  return secretTextValue(auth, 'Cartesia API key')
}

function parseObject(value: unknown, name: string): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      // handled below
    }
    throw new Error(`${name} must be a JSON object`)
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${name} must be a JSON object`)
}

async function parseResponse(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    return response.json()
  }
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function cartesiaJsonRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; body?: Record<string, unknown>; query?: Record<string, unknown>; version?: string } = {},
): Promise<T> {
  const url = new URL(path, BASE_URL)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${cartesiaKey(auth)}`,
      'Cartesia-Version': options.version || DEFAULT_VERSION,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const parsed = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`Cartesia API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

const synthesizeSpeech = createAction({
  name: 'synthesize_speech',
  displayName: 'Synthesize Speech',
  description: 'Generate speech with Cartesia TTS and return base64 audio.',
  requireAuth: true,
  props: {
    modelId: Property.ShortText({ displayName: 'Model ID', required: true, defaultValue: 'sonic-3.5' }),
    transcript: Property.LongText({ displayName: 'Transcript', description: 'Text to synthesize. Keep length explicit to control spend.', required: true }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: true }),
    container: Property.StaticDropdown({
      displayName: 'Container',
      required: true,
      defaultValue: 'mp3',
      options: {
        options: [
          { label: 'MP3', value: 'mp3' },
          { label: 'WAV', value: 'wav' },
          { label: 'Raw', value: 'raw' },
        ],
      },
    }),
    sampleRate: Property.Number({ displayName: 'Sample Rate', required: false }),
    speed: Property.StaticDropdown({
      displayName: 'Speed',
      required: false,
      defaultValue: 'normal',
      options: {
        options: [
          { label: 'Slow', value: 'slow' },
          { label: 'Normal', value: 'normal' },
          { label: 'Fast', value: 'fast' },
        ],
      },
    }),
    generationConfig: Property.Json({
      displayName: 'Generation Config',
      description: 'Optional generation_config JSON, for example volume and numeric speed.',
      required: false,
    }),
  },
  async run(context) {
    const props = context.propsValue as {
      modelId: string
      transcript: string
      voiceId: string
      container: string
      sampleRate?: number
      speed?: string
      generationConfig?: unknown
    }
    const outputFormat: Record<string, unknown> = { container: props.container }
    if (props.sampleRate !== undefined) outputFormat.sample_rate = props.sampleRate
    const response = await fetch(`${BASE_URL}/tts/bytes`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cartesiaKey(context.auth)}`,
        'Cartesia-Version': DEFAULT_VERSION,
        Accept: 'application/octet-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model_id: props.modelId,
        transcript: props.transcript,
        voice: { mode: 'id', id: props.voiceId },
        output_format: outputFormat,
        ...(props.speed ? { speed: props.speed } : {}),
        ...(() => {
          const generationConfig = parseObject(props.generationConfig, 'Generation Config')
          return Object.keys(generationConfig).length ? { generation_config: generationConfig } : {}
        })(),
      }),
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`Cartesia API error (${response.status}): ${error}`)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    return {
      contentType: response.headers.get('content-type') || `audio/${props.container}`,
      base64Audio: bytesToBase64(bytes),
      byteLength: bytes.length,
    }
  },
})

const transcribeAudio = createAction({
  name: 'transcribe_audio',
  displayName: 'Transcribe Audio',
  description: 'Transcribe an audio file by fetching a provided URL and sending it to Cartesia STT.',
  requireAuth: true,
  props: {
    audioUrl: Property.ShortText({ displayName: 'Audio URL', description: 'HTTP(S) URL for the audio file to transcribe.', required: true }),
    model: Property.ShortText({ displayName: 'Model', required: true, defaultValue: 'ink-whisper' }),
    language: Property.ShortText({ displayName: 'Language', description: 'Optional BCP-47/ISO language code such as en.', required: false }),
    timestampGranularities: Property.Array({ displayName: 'Timestamp Granularities', description: 'Optional values such as word.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as { audioUrl: string; model: string; language?: string; timestampGranularities?: string[] }
    const audioUrl = new URL(props.audioUrl)
    if (audioUrl.protocol !== 'https:' && audioUrl.protocol !== 'http:') throw new Error('Audio URL must be HTTP or HTTPS.')
    const audioResponse = await fetch(audioUrl.toString())
    if (!audioResponse.ok) throw new Error(`Audio fetch error (${audioResponse.status}): ${await audioResponse.text()}`)

    const form = new FormData()
    form.append('file', new Blob([await audioResponse.arrayBuffer()], {
      type: audioResponse.headers.get('content-type') || 'application/octet-stream',
    }), audioUrl.pathname.split('/').pop() || 'audio')
    form.append('model', props.model)
    if (props.language) form.append('language', props.language)
    for (const granularity of props.timestampGranularities ?? []) {
      form.append('timestamp_granularities[]', granularity)
    }

    const response = await fetch(`${BASE_URL}/stt`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cartesiaKey(context.auth)}`,
        'Cartesia-Version': DEFAULT_VERSION,
        Accept: 'application/json',
      },
      body: form,
    })
    const parsed = await parseResponse(response)
    if (!response.ok) {
      throw new Error(`Cartesia API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
    }
    return parsed
  },
})

const listVoices = createAction({
  name: 'list_voices',
  displayName: 'List Voices',
  description: 'List available Cartesia voices.',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 20 }),
    startingAfter: Property.ShortText({ displayName: 'Starting After', required: false }),
    isOwner: Property.Checkbox({ displayName: 'Owned Voices Only', required: false }),
  },
  async run(context) {
    const { limit, startingAfter, isOwner } = context.propsValue as { limit?: number; startingAfter?: string; isOwner?: boolean }
    return cartesiaJsonRequest(context.auth, '/voices', { query: { limit, starting_after: startingAfter, is_owner: isOwner } })
  },
})

const getVoice = createAction({
  name: 'get_voice',
  displayName: 'Get Voice',
  description: 'Get details for a Cartesia voice.',
  requireAuth: true,
  props: {
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: true }),
    includePreviewUrl: Property.Checkbox({ displayName: 'Include Preview URL', required: false, defaultValue: false }),
  },
  async run(context) {
    const { voiceId, includePreviewUrl } = context.propsValue as { voiceId: string; includePreviewUrl?: boolean }
    return cartesiaJsonRequest(context.auth, `/voices/${encodeURIComponent(voiceId)}`, {
      query: { 'expand[]': includePreviewUrl ? 'preview_file_url' : undefined },
    })
  },
})

const deleteVoice = createAction({
  name: 'delete_voice',
  displayName: 'Delete Voice',
  description: 'Delete a Cartesia voice by ID.',
  requireAuth: true,
  props: {
    voiceId: Property.ShortText({ displayName: 'Voice ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Delete', required: true, defaultValue: false }),
  },
  async run(context) {
    const { voiceId, confirm } = context.propsValue as { voiceId: string; confirm?: boolean }
    if (!confirm) throw new Error('Confirm Delete must be checked to delete a Cartesia voice.')
    return cartesiaJsonRequest(context.auth, `/voices/${encodeURIComponent(voiceId)}`, { method: 'DELETE' })
  },
})

const createAccessToken = createAction({
  name: 'create_access_token',
  displayName: 'Create Access Token',
  description: 'Create a short-lived Cartesia client access token with explicit grants.',
  requireAuth: true,
  props: {
    tts: Property.Checkbox({ displayName: 'Grant TTS', required: false, defaultValue: false }),
    stt: Property.Checkbox({ displayName: 'Grant STT', required: false, defaultValue: false }),
    agent: Property.Checkbox({ displayName: 'Grant Agent', required: false, defaultValue: false }),
    expiresIn: Property.Number({ displayName: 'Expires In Seconds', required: true, defaultValue: 300 }),
  },
  async run(context) {
    const { tts, stt, agent, expiresIn } = context.propsValue as { tts?: boolean; stt?: boolean; agent?: boolean; expiresIn: number }
    if (!tts && !stt && !agent) throw new Error('At least one grant must be selected.')
    return cartesiaJsonRequest(context.auth, '/access-token', {
      method: 'POST',
      body: { grants: { tts: Boolean(tts), stt: Boolean(stt), agent: Boolean(agent) }, expires_in: expiresIn },
    })
  },
})

export const cartesia = createPiece({
  displayName: 'Cartesia',
  description: 'Low-latency voice AI for text-to-speech, speech-to-text, and voices',
  logoUrl: 'https://weavz.io/integrations/cartesia.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Cartesia API key from play.cartesia.ai/keys.',
    required: true,
  }),
  actions: [synthesizeSpeech, transcribeAudio, listVoices, getVoice, deleteVoice, createAccessToken],
  triggers: [],
})
