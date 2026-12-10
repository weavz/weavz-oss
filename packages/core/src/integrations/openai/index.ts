import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { getSecretText, normalizeJsonObjectInput, runJsonModelWithRetry } from '../ai-json'
import { aiProviderModelProp } from '../ai-model-catalog'

const BASE_URL = 'https://api.openai.com/v1'

async function openaiRequest(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`OpenAI API error (${response.status}): ${error}`)
  }
  return response.json()
}

function openaiApiKey(auth: unknown): string {
  return getSecretText(auth, 'OpenAI')
}

function chatCompletionText(response: unknown): string {
  const content = (response as {
    choices?: Array<{ message?: { content?: unknown } }>
  }).choices?.[0]?.message?.content
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('OpenAI returned an empty chat completion.')
  }
  return content.trim()
}

const chatCompletionAction = createAction({
  name: 'chat_completion',
  displayName: 'Chat Completion',
  description: 'Generate a chat completion using OpenAI models',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('openai', 'language', {
      description: 'The OpenAI language model to use. Options refresh from the current model catalog when available.',
    }),
    system_message: Property.LongText({
      displayName: 'System Message',
      description: 'Optional system message to set the behavior of the assistant',
      required: false,
    }),
    messages: Property.Json({
      displayName: 'Messages',
      description: 'Array of message objects with role and content (e.g., [{"role": "user", "content": "Hello"}])',
      required: true,
    }),
    temperature: Property.Number({
      displayName: 'Temperature',
      description: 'Sampling temperature between 0 and 2',
      required: false,
      defaultValue: 1,
    }),
    max_tokens: Property.Number({
      displayName: 'Max Tokens',
      description: 'Maximum number of tokens to generate',
      required: false,
    }),
  },
  async run(context) {
    const { model, system_message, messages, temperature, max_tokens } = context.propsValue as unknown as {
      model: string; system_message?: string; messages: unknown; temperature?: number; max_tokens?: number
    }
    const apiKey = openaiApiKey(context.auth)
    const msgArray = Array.isArray(messages) ? messages : JSON.parse(messages as string)
    const allMessages = system_message
      ? [{ role: 'system', content: system_message }, ...msgArray]
      : msgArray
    const body: Record<string, unknown> = { model, messages: allMessages }
    if (temperature !== undefined) body.temperature = temperature
    if (max_tokens !== undefined) body.max_tokens = max_tokens
    return openaiRequest(apiKey, '/chat/completions', 'POST', body)
  },
})

const askJsonAction = createAction({
  name: 'ask_json',
  displayName: 'Ask JSON',
  description: 'Ask OpenAI for structured JSON and return a parsed JSON value with raw text metadata.',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('openai', 'language', {
      description: 'The OpenAI language model to use for JSON output.',
    }),
    prompt: Property.LongText({
      displayName: 'Prompt',
      description: 'The task or question to answer as JSON.',
      required: true,
    }),
    schema: Property.Json({
      displayName: 'JSON Schema or Shape',
      description: 'Optional JSON object describing the expected output shape. Keep it compact.',
      required: false,
    }),
    instructions: Property.LongText({
      displayName: 'Additional Instructions',
      description: 'Optional extra constraints for the JSON response.',
      required: false,
    }),
    temperature: Property.Number({
      displayName: 'Temperature',
      description: 'Sampling temperature between 0 and 2.',
      required: false,
      defaultValue: 0,
    }),
    max_tokens: Property.Number({
      displayName: 'Max Tokens',
      description: 'Maximum number of tokens to generate.',
      required: false,
    }),
  },
  async run(context) {
    const { model, prompt, schema, instructions, temperature, max_tokens } = context.propsValue as unknown as {
      model: string
      prompt: string
      schema?: unknown
      instructions?: string
      temperature?: number
      max_tokens?: number
    }
    const apiKey = openaiApiKey(context.auth)
    const schemaObject = normalizeJsonObjectInput(schema, 'schema')

    return runJsonModelWithRetry({
      prompt,
      schema: schemaObject,
      instructions,
      producedBy: 'openai.ask_json',
      call: async (jsonPrompt) => {
        const messages = [
          { role: 'system', content: 'You return only valid JSON.' },
          { role: 'user', content: jsonPrompt },
        ]
        const body: Record<string, unknown> = {
          model,
          messages,
          response_format: { type: 'json_object' },
        }
        if (temperature !== undefined) body.temperature = temperature
        if (max_tokens !== undefined) body.max_tokens = max_tokens
        const response = await openaiRequest(apiKey, '/chat/completions', 'POST', body)
        return chatCompletionText(response)
      },
    })
  },
})

const createEmbeddingAction = createAction({
  name: 'create_embedding',
  displayName: 'Create Embedding',
  description: 'Create an embedding vector for the given input text',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('openai', 'embedding', {
      description: 'The OpenAI embedding model to use.',
    }),
    input: Property.LongText({
      displayName: 'Input',
      description: 'The text to embed',
      required: true,
    }),
  },
  async run(context) {
    const { model, input } = context.propsValue as unknown as { model: string; input: string }
    return openaiRequest(openaiApiKey(context.auth), '/embeddings', 'POST', { model, input })
  },
})

const generateImageAction = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Generate an image using an OpenAI image model',
  requireAuth: true,
  props: {
    prompt: Property.LongText({
      displayName: 'Prompt',
      description: 'A text description of the desired image',
      required: true,
    }),
    model: aiProviderModelProp('openai', 'image', {
      required: false,
      description: 'The OpenAI image model to use. Current GPT-image models appear here when available.',
    }),
    size: Property.StaticDropdown({
      displayName: 'Size',
      required: false,
      defaultValue: '1024x1024',
      options: {
        options: [
          { label: '1024x1024', value: '1024x1024' },
          { label: '1792x1024', value: '1792x1024' },
          { label: '1024x1792', value: '1024x1792' },
          { label: '512x512', value: '512x512' },
          { label: '256x256', value: '256x256' },
        ],
      },
    }),
    n: Property.Number({
      displayName: 'Number of Images',
      description: 'Number of images to generate',
      required: false,
      defaultValue: 1,
    }),
  },
  async run(context) {
    const { prompt, model, size, n } = context.propsValue as unknown as {
      prompt: string; model?: string; size?: string; n?: number
    }
    const body: Record<string, unknown> = { prompt }
    if (model) body.model = model
    if (size) body.size = size
    if (n) body.n = n
    return openaiRequest(openaiApiKey(context.auth), '/images/generations', 'POST', body)
  },
})

const transcribeAudioAction = createAction({
  name: 'transcribe_audio',
  displayName: 'Transcribe Audio',
  description: 'Transcribe audio to text using Whisper',
  requireAuth: true,
  props: {
    file_url: Property.ShortText({
      displayName: 'Audio File URL',
      description: 'URL of the audio file to transcribe',
      required: true,
    }),
    model: Property.ShortText({
      displayName: 'Model',
      required: false,
      defaultValue: 'whisper-1',
    }),
    language: Property.ShortText({
      displayName: 'Language',
      description: 'ISO-639-1 language code (e.g., en)',
      required: false,
    }),
  },
  async run(context) {
    const { file_url, model, language } = context.propsValue as unknown as {
      file_url: string; model?: string; language?: string
    }
    const apiKey = openaiApiKey(context.auth)
    const fileResponse = await fetch(file_url)
    if (!fileResponse.ok) throw new Error(`Failed to fetch audio file: ${fileResponse.status}`)
    const fileBlob = await fileResponse.blob()
    const fileName = file_url.split('/').pop() || 'audio.mp3'
    const formData = new FormData()
    formData.append('file', fileBlob, fileName)
    formData.append('model', model || 'whisper-1')
    if (language) formData.append('language', language)
    const response = await fetch(`${BASE_URL}/audio/transcriptions`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}` },
      body: formData,
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`OpenAI API error (${response.status}): ${error}`)
    }
    return response.json()
  },
})

const textToSpeechAction = createAction({
  name: 'text_to_speech',
  displayName: 'Text to Speech',
  description: 'Generate audio from text using OpenAI TTS',
  requireAuth: true,
  props: {
    input: Property.LongText({
      displayName: 'Input Text',
      description: 'The text to convert to speech (max 4096 characters)',
      required: true,
    }),
    model: Property.StaticDropdown({
      displayName: 'Model',
      required: false,
      defaultValue: 'tts-1',
      options: {
        options: [
          { label: 'TTS-1', value: 'tts-1' },
          { label: 'TTS-1 HD', value: 'tts-1-hd' },
        ],
      },
    }),
    voice: Property.StaticDropdown({
      displayName: 'Voice',
      required: true,
      defaultValue: 'alloy',
      options: {
        options: [
          { label: 'Alloy', value: 'alloy' },
          { label: 'Echo', value: 'echo' },
          { label: 'Fable', value: 'fable' },
          { label: 'Onyx', value: 'onyx' },
          { label: 'Nova', value: 'nova' },
          { label: 'Shimmer', value: 'shimmer' },
        ],
      },
    }),
    response_format: Property.StaticDropdown({
      displayName: 'Response Format',
      required: false,
      defaultValue: 'mp3',
      options: {
        options: [
          { label: 'MP3', value: 'mp3' },
          { label: 'Opus', value: 'opus' },
          { label: 'AAC', value: 'aac' },
          { label: 'FLAC', value: 'flac' },
        ],
      },
    }),
  },
  async run(context) {
    const { input, model, voice, response_format } = context.propsValue as unknown as {
      input: string; model?: string; voice: string; response_format?: string
    }
    const apiKey = openaiApiKey(context.auth)
    const body: Record<string, unknown> = { input, voice, model: model || 'tts-1' }
    if (response_format) body.response_format = response_format
    const response = await fetch(`${BASE_URL}/audio/speech`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`OpenAI API error (${response.status}): ${error}`)
    }
    const arrayBuffer = await response.arrayBuffer()
    const bytes = new Uint8Array(arrayBuffer)
    let binary = ''
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
    const base64 = btoa(binary)
    return { audio_base64: base64, format: response_format || 'mp3' }
  },
})

const listModelsAction = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'List all available OpenAI models',
  requireAuth: true,
  props: {},
  async run(context) {
    return openaiRequest(openaiApiKey(context.auth), '/models')
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the OpenAI API',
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
      description: 'API path (e.g., /chat/completions)',
      required: true,
    }),
    body: Property.Json({
      displayName: 'Body',
      description: 'Request body (JSON)',
      required: false,
    }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as {
      method: string; path: string; body?: Record<string, unknown>
    }
    return openaiRequest(openaiApiKey(context.auth), path, method, body ?? undefined)
  },
})

export const openai = createPiece({
  displayName: 'OpenAI',
  description: 'AI models for chat completion, embeddings, image generation, speech, and transcription',
  logoUrl: 'https://weavz.io/integrations/openai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your OpenAI API key',
    required: true,
  }),
  actions: [
    chatCompletionAction,
    askJsonAction,
    createEmbeddingAction,
    generateImageAction,
    transcribeAudioAction,
    textToSpeechAction,
    listModelsAction,
    customApiCallAction,
  ],
  triggers: [],
})
