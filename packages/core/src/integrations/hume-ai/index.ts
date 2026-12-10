import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://api.hume.ai'

function humeKey(auth: unknown): string {
  return secretTextValue(auth, 'Hume API key')
}

function parseJson(value: unknown, name: string, fallback: unknown): unknown {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${name} must be valid JSON`)
  }
}

async function humeRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; body?: Record<string, unknown>; query?: Record<string, unknown> } = {},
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
      'X-Hume-Api-Key': humeKey(auth),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const parsed = text ? parseText(text) : null
  if (!response.ok) {
    throw new Error(`Hume API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

function parseText(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

const synthesizeSpeech = createAction({
  name: 'synthesize_speech',
  displayName: 'Synthesize Speech',
  description: 'Generate speech with Hume Octave TTS and return base64 audio plus metadata.',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', description: 'Text to synthesize. Keep inputs bounded to control cost.', required: true }),
    voiceName: Property.ShortText({ displayName: 'Voice Name', description: 'Optional voice name from Hume voice library or custom voices.', required: false }),
    voiceId: Property.ShortText({ displayName: 'Voice ID', description: 'Optional voice ID. Preferred when using a saved custom voice.', required: false }),
    voiceProvider: Property.StaticDropdown({
      displayName: 'Voice Provider',
      required: false,
      defaultValue: 'HUME_AI',
      options: { options: [{ label: 'Hume AI', value: 'HUME_AI' }, { label: 'Custom Voice', value: 'CUSTOM_VOICE' }] },
    }),
    description: Property.LongText({ displayName: 'Delivery Description', description: 'Optional style/prosody instruction for this utterance.', required: false }),
    format: Property.StaticDropdown({
      displayName: 'Audio Format',
      required: false,
      defaultValue: 'mp3',
      options: { options: [{ label: 'MP3', value: 'mp3' }, { label: 'WAV', value: 'wav' }, { label: 'PCM', value: 'pcm' }] },
    }),
    numGenerations: Property.Number({ displayName: 'Number of Generations', description: '1 to 5. Higher values spend more credits.', required: true, defaultValue: 1 }),
    version: Property.StaticDropdown({
      displayName: 'Octave Version',
      required: false,
      options: { options: [{ label: 'Auto', value: '' }, { label: 'Octave 1', value: '1' }, { label: 'Octave 2', value: '2' }] },
    }),
    temperature: Property.Number({ displayName: 'Temperature', required: false }),
    context: Property.Json({ displayName: 'Context', description: 'Optional Hume TTS context object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      text: string
      voiceName?: string
      voiceId?: string
      voiceProvider?: string
      description?: string
      format?: string
      numGenerations: number
      version?: string
      temperature?: number
      context?: unknown
    }
    if (props.numGenerations < 1 || props.numGenerations > 5) throw new Error('Number of Generations must be between 1 and 5.')
    const voice = props.voiceId || props.voiceName
      ? {
          provider: props.voiceProvider || 'HUME_AI',
          ...(props.voiceId ? { id: props.voiceId } : {}),
          ...(props.voiceName ? { name: props.voiceName } : {}),
        }
      : undefined
    const body: Record<string, unknown> = {
      utterances: [{ text: props.text, ...(props.description ? { description: props.description } : {}), ...(voice ? { voice } : {}) }],
      format: { type: props.format || 'mp3' },
      num_generations: props.numGenerations,
    }
    if (props.version) body.version = props.version
    if (props.temperature !== undefined) body.temperature = props.temperature
    const parsedContext = parseJson(props.context, 'Context', undefined)
    if (parsedContext !== undefined) body.context = parsedContext
    return humeRequest(context.auth, '/v0/tts', { method: 'POST', body })
  },
})

const listVoices = createAction({
  name: 'list_voices',
  displayName: 'List Voices',
  description: 'List Hume preset or custom TTS voices.',
  requireAuth: true,
  props: {
    provider: Property.StaticDropdown({
      displayName: 'Provider',
      required: true,
      defaultValue: 'HUME_AI',
      options: { options: [{ label: 'Hume AI', value: 'HUME_AI' }, { label: 'Custom Voice', value: 'CUSTOM_VOICE' }] },
    }),
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
    filterTags: Property.Array({ displayName: 'Filter Tags', description: 'Optional tags like GENDER:Male or LANGUAGE:Japanese.', required: false }),
  },
  async run(context) {
    const { provider, pageNumber, pageSize, filterTags } = context.propsValue as {
      provider: string; pageNumber?: number; pageSize?: number; filterTags?: string[]
    }
    return humeRequest(context.auth, '/v0/tts/voices', {
      query: { provider, page_number: pageNumber, page_size: pageSize, filter_tag: filterTags },
    })
  },
})

const listEviConfigs = createAction({
  name: 'list_evi_configs',
  displayName: 'List EVI Configs',
  description: 'List Empathic Voice Interface configs for account inspection.',
  requireAuth: true,
  props: {
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { pageNumber, pageSize } = context.propsValue as { pageNumber?: number; pageSize?: number }
    return humeRequest(context.auth, '/v0/evi/configs', { query: { page_number: pageNumber, page_size: pageSize } })
  },
})

const listChats = createAction({
  name: 'list_chats',
  displayName: 'List EVI Chats',
  description: 'List recent EVI chats for audit and follow-up workflows.',
  requireAuth: true,
  props: {
    pageNumber: Property.Number({ displayName: 'Page Number', required: false, defaultValue: 0 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { pageNumber, pageSize } = context.propsValue as { pageNumber?: number; pageSize?: number }
    return humeRequest(context.auth, '/v0/evi/chats', { query: { page_number: pageNumber, page_size: pageSize } })
  },
})

const getChatAudio = createAction({
  name: 'get_chat_audio',
  displayName: 'Get Chat Audio',
  description: 'Get metadata or redirect information for EVI chat audio.',
  requireAuth: true,
  props: {
    chatId: Property.ShortText({ displayName: 'Chat ID', required: true }),
  },
  async run(context) {
    const { chatId } = context.propsValue as { chatId: string }
    return humeRequest(context.auth, `/v0/evi/chats/${encodeURIComponent(chatId)}/audio`)
  },
})

export const humeAi = createPiece({
  displayName: 'Hume AI',
  description: 'Expressive text-to-speech and Empathic Voice Interface account tools',
  logoUrl: 'https://weavz.io/integrations/hume-ai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.COMMUNICATION],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Hume API key from the Hume platform.',
    required: true,
  }),
  actions: [synthesizeSpeech, listVoices, listEviConfigs, listChats, getChatAudio],
  triggers: [],
})
