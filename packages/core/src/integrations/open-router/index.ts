import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { aiProviderModelProp } from '../ai-model-catalog'

const BASE_URL = 'https://openrouter.ai/api/v1'

function openRouterKey(auth: unknown): string {
  return secretTextValue(auth, 'OpenRouter API key')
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

async function openRouterRequest<T = unknown>(
  auth: unknown,
  path: string,
  options: { method?: string; body?: Record<string, unknown>; query?: Record<string, unknown>; metadata?: boolean } = {},
): Promise<T> {
  const url = new URL(path, BASE_URL)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${openRouterKey(auth)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(options.metadata ? { 'X-OpenRouter-Metadata': 'enabled' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  const parsed = text ? parseText(text) : null
  if (!response.ok) {
    throw new Error(`OpenRouter API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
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

const chatCompletion = createAction({
  name: 'chat_completion',
  displayName: 'Chat Completion',
  description: 'Generate a non-streaming chat completion through OpenRouter.',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('open-router', 'language', {
      description: 'OpenRouter model slug, for example openai/gpt-5.2-pro or anthropic/claude-sonnet-4.5. Options refresh from the current model catalog when available.',
    }),
    customModel: Property.ShortText({
      displayName: 'Custom Model',
      description: 'Optional OpenRouter model slug. When set, this overrides Model.',
      required: false,
    }),
    messages: Property.Json({
      displayName: 'Messages',
      description: 'Array of chat messages. Include only needed context to control token spend.',
      required: true,
    }),
    maxTokens: Property.Number({ displayName: 'Max Tokens', description: 'Maximum output tokens. Set explicitly to control cost.', required: true, defaultValue: 512 }),
    temperature: Property.Number({ displayName: 'Temperature', required: false }),
    topP: Property.Number({ displayName: 'Top P', required: false }),
    responseFormat: Property.Json({ displayName: 'Response Format', description: 'Optional response_format object.', required: false }),
    providerRouting: Property.Json({ displayName: 'Provider Routing', description: 'Optional OpenRouter provider routing preferences.', required: false }),
    includeMetadata: Property.Checkbox({ displayName: 'Include Routing Metadata', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      model: string
      customModel?: string
      messages: unknown
      maxTokens: number
      temperature?: number
      topP?: number
      responseFormat?: unknown
      providerRouting?: unknown
      includeMetadata?: boolean
    }
    const messages = parseJson(props.messages, 'Messages', [])
    if (!Array.isArray(messages)) throw new Error('Messages must be an array.')
    const body: Record<string, unknown> = {
      model: props.customModel?.trim() || props.model,
      messages,
      max_tokens: props.maxTokens,
    }
    if (props.temperature !== undefined) body.temperature = props.temperature
    if (props.topP !== undefined) body.top_p = props.topP
    const responseFormat = parseJson(props.responseFormat, 'Response Format', undefined)
    if (responseFormat !== undefined) body.response_format = responseFormat
    const provider = parseJson(props.providerRouting, 'Provider Routing', undefined)
    if (provider !== undefined) body.provider = provider
    return openRouterRequest(context.auth, '/chat/completions', { method: 'POST', body, metadata: props.includeMetadata })
  },
})

const listModels = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'List OpenRouter models with server-side filters.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Search Query', required: false }),
    inputModalities: Property.ShortText({ displayName: 'Input Modalities', description: 'Comma-separated values: text,image,audio,file.', required: false }),
    outputModalities: Property.ShortText({ displayName: 'Output Modalities', description: 'Comma-separated values: text,image,audio,embeddings or all.', required: false }),
    supportedParameters: Property.ShortText({ displayName: 'Supported Parameters', description: 'Comma-separated parameter names such as tools,max_tokens.', required: false }),
    providers: Property.ShortText({ displayName: 'Providers', description: 'Comma-separated provider names.', required: false }),
    sort: Property.StaticDropdown({
      displayName: 'Sort',
      required: false,
      options: {
        options: [
          { label: 'Default', value: '' },
          { label: 'Most Popular', value: 'most-popular' },
          { label: 'Newest', value: 'newest' },
          { label: 'Context High to Low', value: 'context-high-to-low' },
          { label: 'Latency Low to High', value: 'latency-low-to-high' },
          { label: 'Pricing Low to High', value: 'pricing-low-to-high' },
        ],
      },
    }),
  },
  async run(context) {
    const props = context.propsValue as Record<string, string | undefined>
    return openRouterRequest(context.auth, '/models', {
      query: {
        q: props.query,
        input_modalities: props.inputModalities,
        output_modalities: props.outputModalities,
        supported_parameters: props.supportedParameters,
        providers: props.providers,
        sort: props.sort,
      },
    })
  },
})

const listModelEndpoints = createAction({
  name: 'list_model_endpoints',
  displayName: 'List Model Endpoints',
  description: 'List provider endpoints for a specific OpenRouter model.',
  requireAuth: true,
  props: {
    model: Property.ShortText({ displayName: 'Model', description: 'Model slug like openai/gpt-4. Use author/slug format.', required: true }),
  },
  async run(context) {
    const { model } = context.propsValue as { model: string }
    const [author, ...slugParts] = model.split('/')
    if (!author || slugParts.length === 0) throw new Error('Model must use author/slug format, for example openai/gpt-4.')
    return openRouterRequest(context.auth, `/models/${encodeURIComponent(author)}/${encodeURIComponent(slugParts.join('/'))}/endpoints`)
  },
})

const getCredits = createAction({
  name: 'get_credits',
  displayName: 'Get Credits',
  description: 'Get OpenRouter credit totals for a management key.',
  requireAuth: true,
  props: {},
  async run(context) {
    return openRouterRequest(context.auth, '/credits')
  },
})

export const openRouter = createPiece({
  displayName: 'OpenRouter',
  description: 'Route chat completions across AI model providers with OpenRouter',
  logoUrl: 'https://weavz.io/integrations/open-router.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'OpenRouter API key. Management-key-only actions require a management key.',
    required: true,
  }),
  actions: [chatCompletion, listModels, listModelEndpoints, getCredits],
  triggers: [],
})
