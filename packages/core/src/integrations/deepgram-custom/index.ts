import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.deepgram.com/v1'

async function deepgramRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown> | string) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Token ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Deepgram API error (${response.status}): ${error}`)
  }
  return response.json()
}

const transcribeAudioAction = createAction({
  name: 'transcribe_audio',
  displayName: 'Transcribe Audio',
  description: 'Transcribe audio from a URL using Deepgram speech-to-text',
  requireAuth: true,
  props: {
    audioUrl: Property.ShortText({ displayName: 'Audio URL', description: 'URL of the audio file to transcribe', required: true }),
    model: Property.StaticDropdown({
      displayName: 'Model',
      required: false,
      defaultValue: 'nova-2',
      options: {
        options: [
          { label: 'Nova 2 (Latest)', value: 'nova-2' },
          { label: 'Nova', value: 'nova' },
          { label: 'Enhanced', value: 'enhanced' },
          { label: 'Base', value: 'base' },
        ],
      },
    }),
    language: Property.ShortText({ displayName: 'Language', description: 'BCP-47 language code (e.g., en-US)', required: false, defaultValue: 'en' }),
    punctuate: Property.Checkbox({ displayName: 'Punctuate', description: 'Add punctuation to transcript', required: false }),
    diarize: Property.Checkbox({ displayName: 'Diarize', description: 'Identify different speakers', required: false }),
    summarize: Property.Checkbox({ displayName: 'Summarize', description: 'Generate a summary of the audio', required: false }),
  },
  async run(context) {
    const { audioUrl, model, language, punctuate, diarize, summarize } = context.propsValue as unknown as {
      audioUrl: string; model?: string; language?: string; punctuate?: boolean; diarize?: boolean; summarize?: boolean
    }
    const params = new URLSearchParams()
    params.set('model', model || 'nova-2')
    if (language) params.set('language', language)
    if (punctuate) params.set('punctuate', 'true')
    if (diarize) params.set('diarize', 'true')
    if (summarize) params.set('summarize', 'v2')
    return deepgramRequest(context.auth as unknown as string, `/listen?${params}`, 'POST', { url: audioUrl })
  },
})

const transcribeUrlAction = createAction({
  name: 'transcribe_url',
  displayName: 'Transcribe from URL',
  description: 'Transcribe pre-recorded audio from a URL with custom options',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Audio URL', required: true }),
    options: Property.Json({
      displayName: 'Options',
      description: 'Query parameters as JSON (e.g., {"model": "nova-2", "smart_format": true})',
      required: false,
    }),
  },
  async run(context) {
    const { url, options } = context.propsValue as unknown as {
      url: string; options?: Record<string, unknown>
    }
    const params = new URLSearchParams()
    if (options) {
      Object.entries(options).forEach(([key, value]) => {
        params.set(key, String(value))
      })
    }
    const query = params.toString()
    return deepgramRequest(context.auth as unknown as string, `/listen${query ? `?${query}` : ''}`, 'POST', { url })
  },
})

const getTranscriptAction = createAction({
  name: 'get_transcript',
  displayName: 'Get Transcript',
  description: 'Retrieve a previously submitted transcription request',
  requireAuth: true,
  props: {
    requestId: Property.ShortText({ displayName: 'Request ID', description: 'The ID of the transcription request', required: true }),
  },
  async run(context) {
    const { requestId } = context.propsValue as unknown as { requestId: string }
    return deepgramRequest(context.auth as unknown as string, `/listen/${requestId}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Deepgram API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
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
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return deepgramRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const deepgramCustom = createPiece({
  displayName: 'Deepgram',
  description: 'AI-powered speech-to-text and audio intelligence platform',
  logoUrl: 'https://weavz.io/integrations/deepgram-custom.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Deepgram API key',
    required: true,
  }),
  actions: [transcribeAudioAction, transcribeUrlAction, getTranscriptAction, customApiCallAction],
  triggers: [],
})
