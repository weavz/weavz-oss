import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.play.ht/api/v2'

type PlayHTAuth = {
  apiKey: string
  userId: string
}

async function playhtRequest(auth: PlayHTAuth, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${auth.apiKey}`,
      'X-USER-ID': auth.userId,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(`Play.ht API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

// --- Actions ---

const createSpeechAction = createAction({
  name: 'create_speech',
  displayName: 'Create Speech',
  description: 'Convert text to speech using AI voices',
  requireAuth: true,
  props: {
    text: Property.LongText({ displayName: 'Text', description: 'Text to convert to speech', required: true }),
    voice: Property.ShortText({ displayName: 'Voice', description: 'Voice ID to use', required: true }),
    output_format: Property.StaticDropdown({
      displayName: 'Output Format', required: false,
      options: {
        options: [
          { label: 'MP3', value: 'mp3' },
          { label: 'WAV', value: 'wav' },
        ],
      },
    }),
  },
  async run(context) {
    const { text, voice, output_format } = context.propsValue as unknown as {
      text: string; voice: string; output_format?: string
    }
    const auth = context.auth as unknown as PlayHTAuth
    const body: Record<string, unknown> = { text, voice }
    if (output_format) body.output_format = output_format
    return playhtRequest(auth, '/tts', 'POST', body)
  },
})

const listVoicesAction = createAction({
  name: 'list_voices',
  displayName: 'List Voices',
  description: 'List all available voices',
  requireAuth: true,
  props: {},
  async run(context) {
    const auth = context.auth as unknown as PlayHTAuth
    return playhtRequest(auth, '/voices')
  },
})

const getAudioAction = createAction({
  name: 'get_audio',
  displayName: 'Get Audio',
  description: 'Get the status and audio URL for a TTS job',
  requireAuth: true,
  props: {
    transcriptionId: Property.ShortText({ displayName: 'Transcription ID', required: true }),
  },
  async run(context) {
    const { transcriptionId } = context.propsValue as unknown as { transcriptionId: string }
    const auth = context.auth as unknown as PlayHTAuth
    return playhtRequest(auth, `/tts/${transcriptionId}`)
  },
})

const cloneVoiceAction = createAction({
  name: 'clone_voice',
  displayName: 'Clone Voice',
  description: 'Create a cloned voice from a sample audio',
  requireAuth: true,
  props: {
    voice_name: Property.ShortText({ displayName: 'Voice Name', required: true }),
    sample_file_url: Property.ShortText({ displayName: 'Sample File URL', description: 'URL to the sample audio file', required: true }),
  },
  async run(context) {
    const { voice_name, sample_file_url } = context.propsValue as unknown as { voice_name: string; sample_file_url: string }
    const auth = context.auth as unknown as PlayHTAuth
    return playhtRequest(auth, '/cloned-voices', 'POST', { voice_name, sample_file_url })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Play.ht API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /voices)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const auth = context.auth as unknown as PlayHTAuth
    return playhtRequest(auth, path, method, body ?? undefined)
  },
})

// --- Triggers ---

const speechCompletedTrigger = createTrigger({
  name: 'speech_completed',
  displayName: 'Speech Completed',
  description: 'Triggers when a text-to-speech job completes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {},
  sampleData: {
    id: 'tts_123',
    status: 'complete',
    output: { url: 'https://play.ht/audio/abc.mp3', duration: 15.5 },
    created_at: '2025-01-01T00:00:00.000Z',
  },
  async onEnable(context) {
    await context.store.put('lastPoll', new Date().toISOString())
  },
  async onDisable() {},
  async run(context) {
    const lastPoll = (await context.store.get('lastPoll')) as string | null
    const auth = context.auth as unknown as PlayHTAuth
    const data = await playhtRequest(auth, '/tts?sort=-created_at&limit=20') as Array<{
      id: string; status: string; created_at: string; [key: string]: unknown
    }>
    const jobs = Array.isArray(data) ? data : []
    const completedJobs = jobs.filter((j) => {
      if (j.status !== 'complete') return false
      if (lastPoll && new Date(j.created_at) <= new Date(lastPoll)) return false
      return true
    })
    await context.store.put('lastPoll', new Date().toISOString())
    return completedJobs
  },
})

export const playHt = createPiece({
  displayName: 'Play.ht',
  description: 'AI text-to-speech and voice cloning platform',
  logoUrl: 'https://weavz.io/integrations/play-ht.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Play.ht Authentication',
    description: 'Your Play.ht API credentials',
    required: true,
    props: {
      apiKey: Property.ShortText({ displayName: 'API Key', required: true }),
      userId: Property.ShortText({ displayName: 'User ID', required: true }),
    },
  }),
  actions: [createSpeechAction, listVoicesAction, getAudioAction, cloneVoiceAction, customApiCallAction],
  triggers: [speechCompletedTrigger],
})
