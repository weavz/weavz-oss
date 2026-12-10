import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { aiProviderModelProp } from '../ai-model-catalog'

const BASE_URL = 'https://api.together.xyz/v1'

async function togetherRequest(apiKey: string, path: string, method: string, body?: Record<string, unknown>) {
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
    throw new Error(`Together AI API error (${response.status}): ${error}`)
  }
  return response.json()
}

const chatAction = createAction({
  name: 'chat',
  displayName: 'Chat',
  description: 'Generate a response using Together AI chat models',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('together-ai', 'language', {
      description: 'Together AI chat model to use. Options refresh from the current model catalog when available.',
    }),
    message: Property.LongText({
      displayName: 'Message',
      description: 'The user message to send',
      required: true,
    }),
    system: Property.LongText({
      displayName: 'System Prompt',
      description: 'Optional system prompt',
      required: false,
    }),
    temperature: Property.Number({
      displayName: 'Temperature',
      description: 'Sampling temperature (0-1)',
      required: false,
      defaultValue: 0.7,
    }),
  },
  async run(context) {
    const { model, message, system, temperature } = context.propsValue as unknown as {
      model: string; message: string; system?: string; temperature?: number
    }
    const messages: Array<{ role: string; content: string }> = []
    if (system) messages.push({ role: 'system', content: system })
    messages.push({ role: 'user', content: message })
    return togetherRequest(context.auth as unknown as string, '/chat/completions', 'POST', {
      model,
      messages,
      ...(temperature != null && { temperature }),
    })
  },
})

const embedAction = createAction({
  name: 'embed',
  displayName: 'Create Embeddings',
  description: 'Generate embeddings using Together AI models',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('together-ai', 'embedding', {
      description: 'Together AI embedding model to use.',
    }),
    input: Property.Array({
      displayName: 'Input',
      description: 'List of texts to embed',
      required: true,
    }),
  },
  async run(context) {
    const { model, input } = context.propsValue as unknown as { model: string; input: string[] }
    return togetherRequest(context.auth as unknown as string, '/embeddings', 'POST', {
      model,
      input,
    })
  },
})

const listModelsAction = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'List available models on Together AI',
  requireAuth: true,
  props: {},
  async run(context) {
    return togetherRequest(context.auth as unknown as string, '/models', 'GET')
  },
})

export const togetherAi = createPiece({
  displayName: 'Together AI',
  description: 'Run open-source AI models with fast inference',
  logoUrl: 'https://cdn.activepieces.com/pieces/together-ai.png',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your Together AI API key',
    required: true,
  }),
  actions: [chatAction, embedAction, listModelsAction],
  triggers: [],
})
