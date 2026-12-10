import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type AzureOpenAIAuth = {
  resourceName: string
  apiKey: string
  apiVersion: string
}

function getBaseUrl(auth: AzureOpenAIAuth, deploymentId: string) {
  return `https://${auth.resourceName}.openai.azure.com/openai/deployments/${deploymentId}`
}

async function azureRequest(
  auth: AzureOpenAIAuth,
  deploymentId: string,
  path: string,
  method = 'POST',
  body?: Record<string, unknown>,
) {
  const baseUrl = getBaseUrl(auth, deploymentId)
  const separator = path.includes('?') ? '&' : '?'
  const url = `${baseUrl}${path}${separator}api-version=${auth.apiVersion}`
  const response = await fetch(url, {
    method,
    headers: {
      'api-key': auth.apiKey,
      'Content-Type': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Azure OpenAI API error (${response.status}): ${error}`)
  }
  return response.json()
}

const chatCompletionAction = createAction({
  name: 'chat_completion',
  displayName: 'Chat Completion',
  description: 'Generate a chat completion using an Azure OpenAI deployment',
  requireAuth: true,
  props: {
    deploymentId: Property.ShortText({
      displayName: 'Deployment ID',
      description: 'The name of your Azure OpenAI deployment',
      required: true,
    }),
    system_message: Property.LongText({
      displayName: 'System Message',
      description: 'Optional system message to set assistant behavior',
      required: false,
    }),
    messages: Property.Json({
      displayName: 'Messages',
      description: 'Array of message objects with role and content',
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
    const auth = context.auth as unknown as AzureOpenAIAuth
    const { deploymentId, system_message, messages, temperature, max_tokens } = context.propsValue as unknown as {
      deploymentId: string; system_message?: string; messages: unknown; temperature?: number; max_tokens?: number
    }
    const msgArray = Array.isArray(messages) ? messages : JSON.parse(messages as string)
    const allMessages = system_message
      ? [{ role: 'system', content: system_message }, ...msgArray]
      : msgArray
    const body: Record<string, unknown> = { messages: allMessages }
    if (temperature !== undefined) body.temperature = temperature
    if (max_tokens !== undefined) body.max_tokens = max_tokens
    return azureRequest(auth, deploymentId, '/chat/completions', 'POST', body)
  },
})

const createEmbeddingAction = createAction({
  name: 'create_embedding',
  displayName: 'Create Embedding',
  description: 'Create an embedding vector using an Azure OpenAI embedding deployment',
  requireAuth: true,
  props: {
    deploymentId: Property.ShortText({
      displayName: 'Deployment ID',
      description: 'The name of your Azure OpenAI embedding deployment',
      required: true,
    }),
    input: Property.LongText({
      displayName: 'Input',
      description: 'The text to embed',
      required: true,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureOpenAIAuth
    const { deploymentId, input } = context.propsValue as unknown as { deploymentId: string; input: string }
    return azureRequest(auth, deploymentId, '/embeddings', 'POST', { input })
  },
})

const generateImageAction = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Generate an image using an Azure OpenAI DALL-E deployment',
  requireAuth: true,
  props: {
    deploymentId: Property.ShortText({
      displayName: 'Deployment ID',
      description: 'The name of your Azure OpenAI DALL-E deployment',
      required: true,
    }),
    prompt: Property.LongText({
      displayName: 'Prompt',
      description: 'A text description of the desired image',
      required: true,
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
        ],
      },
    }),
    n: Property.Number({
      displayName: 'Number of Images',
      required: false,
      defaultValue: 1,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureOpenAIAuth
    const { deploymentId, prompt, size, n } = context.propsValue as unknown as {
      deploymentId: string; prompt: string; size?: string; n?: number
    }
    const body: Record<string, unknown> = { prompt }
    if (size) body.size = size
    if (n) body.n = n
    return azureRequest(auth, deploymentId, '/images/generations', 'POST', body)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to Azure OpenAI',
  requireAuth: true,
  props: {
    deploymentId: Property.ShortText({
      displayName: 'Deployment ID',
      description: 'The name of your Azure OpenAI deployment',
      required: true,
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'POST',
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
      description: 'API path after deployment (e.g., /chat/completions)',
      required: true,
    }),
    body: Property.Json({
      displayName: 'Body',
      description: 'Request body (JSON)',
      required: false,
    }),
  },
  async run(context) {
    const auth = context.auth as unknown as AzureOpenAIAuth
    const { deploymentId, method, path, body } = context.propsValue as unknown as {
      deploymentId: string; method: string; path: string; body?: Record<string, unknown>
    }
    return azureRequest(auth, deploymentId, path, method, body ?? undefined)
  },
})

export const azureOpenai = createPiece({
  displayName: 'Azure OpenAI',
  description: 'Microsoft Azure-hosted OpenAI models for chat, embeddings, and image generation',
  logoUrl: 'https://weavz.io/integrations/azure-openai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Your Azure OpenAI credentials',
    required: true,
    props: {
      resourceName: Property.ShortText({
        displayName: 'Resource Name',
        description: 'Your Azure OpenAI resource name (from the Azure portal URL)',
        required: true,
      }),
      apiKey: PieceAuth.SecretText({
        displayName: 'API Key',
        description: 'Your Azure OpenAI API key',
        required: true,
      }),
      apiVersion: Property.ShortText({
        displayName: 'API Version',
        description: 'Azure OpenAI API version',
        required: true,
        defaultValue: '2024-10-21',
      }),
    },
  }),
  actions: [chatCompletionAction, createEmbeddingAction, generateImageAction, customApiCallAction],
  triggers: [],
})
