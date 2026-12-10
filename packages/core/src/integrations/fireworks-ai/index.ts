import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'
import { aiProviderModelProp } from '../ai-model-catalog'

const INFERENCE_URL = 'https://api.fireworks.ai/inference/v1'
const CONTROL_URL = 'https://api.fireworks.ai'

function apiKey(auth: unknown): string {
  return secretTextValue(auth, 'Fireworks AI API key')
}

async function fireworksRequest<T = unknown>(
  auth: unknown,
  baseUrl: string,
  path: string,
  options: { method?: string; body?: Record<string, unknown>; query?: Record<string, unknown>; accept?: string } = {},
): Promise<T> {
  const url = new URL(path, baseUrl)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }

  const response = await fetch(url.toString(), {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${apiKey(auth)}`,
      Accept: options.accept ?? 'application/json',
      'Content-Type': 'application/json',
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })

  const text = await response.text()
  const parsed = text ? safeJson(text) : null
  if (!response.ok) {
    throw new Error(`Fireworks AI API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed as T
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function jsonObject(value: unknown, name: string): Record<string, unknown> {
  if (value === undefined || value === null || value === '') return {}
  if (typeof value === 'string') {
    const parsed = safeJson(value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${name} must be a JSON object`)
    return parsed as Record<string, unknown>
  }
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be a JSON object`)
  return value as Record<string, unknown>
}

function jsonArray(value: unknown, name: string): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') {
    const parsed = safeJson(value)
    if (Array.isArray(parsed)) return parsed
  }
  throw new Error(`${name} must be a JSON array`)
}

const chatCompletion = createAction({
  name: 'chat_completion',
  displayName: 'Chat Completion',
  description: 'Generate a non-streaming chat completion with a Fireworks AI model.',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('fireworks-ai', 'language', {
      description: 'Fireworks model name. Options refresh from the shared model catalog when available.',
    }),
    customModel: Property.ShortText({
      displayName: 'Custom Model',
      description: 'Optional full Fireworks account model path from List Models. When set, this overrides Model.',
      required: false,
    }),
    messages: Property.Json({
      displayName: 'Messages',
      description: 'Array of OpenAI-compatible messages. Include only the conversation needed for this request.',
      required: true,
    }),
    maxTokens: Property.Number({
      displayName: 'Max Tokens',
      description: 'Maximum output tokens. Set this explicitly to control spend.',
      required: true,
      defaultValue: 512,
    }),
    temperature: Property.Number({ displayName: 'Temperature', required: false, defaultValue: 0.7 }),
    topP: Property.Number({ displayName: 'Top P', required: false }),
    stop: Property.Array({ displayName: 'Stop Sequences', required: false }),
    responseFormat: Property.Json({ displayName: 'Response Format', description: 'Optional response_format object.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      model: string
      customModel?: string
      messages: unknown
      maxTokens: number
      temperature?: number
      topP?: number
      stop?: string[]
      responseFormat?: unknown
    }
    const body: Record<string, unknown> = {
      model: props.customModel?.trim() || props.model,
      messages: jsonArray(props.messages, 'Messages'),
      max_tokens: props.maxTokens,
    }
    if (props.temperature !== undefined) body.temperature = props.temperature
    if (props.topP !== undefined) body.top_p = props.topP
    if (props.stop?.length) body.stop = props.stop
    const responseFormat = jsonObject(props.responseFormat, 'Response Format')
    if (Object.keys(responseFormat).length) body.response_format = responseFormat
    return fireworksRequest(context.auth, INFERENCE_URL, '/chat/completions', { method: 'POST', body })
  },
})

const createEmbedding = createAction({
  name: 'create_embedding',
  displayName: 'Create Embedding',
  description: 'Create embeddings for one or more input strings.',
  requireAuth: true,
  props: {
    model: Property.ShortText({
      displayName: 'Model',
      description: 'Embedding model, for example nomic-ai/nomic-embed-text-v1.5 or a Fireworks account model path.',
      required: true,
    }),
    input: Property.Json({
      displayName: 'Input',
      description: 'String or array of strings to embed. Avoid sending unnecessary sensitive text.',
      required: true,
    }),
    dimensions: Property.Number({ displayName: 'Dimensions', required: false }),
  },
  async run(context) {
    const { model, input, dimensions } = context.propsValue as { model: string; input: unknown; dimensions?: number }
    const parsedInput = typeof input === 'string' ? safeJson(input) : input
    const body: Record<string, unknown> = { model, input: parsedInput }
    if (dimensions !== undefined) body.dimensions = dimensions
    return fireworksRequest(context.auth, INFERENCE_URL, '/embeddings', { method: 'POST', body })
  },
})

const rerankDocuments = createAction({
  name: 'rerank_documents',
  displayName: 'Rerank Documents',
  description: 'Score and rerank candidate documents for a query.',
  requireAuth: true,
  props: {
    model: Property.ShortText({
      displayName: 'Model',
      description: 'Reranker model, for example accounts/fireworks/models/qwen3-reranker-8b.',
      required: true,
    }),
    query: Property.LongText({ displayName: 'Query', required: true }),
    documents: Property.Array({ displayName: 'Documents', description: 'Candidate document strings to rank.', required: true }),
    topN: Property.Number({ displayName: 'Top N', description: 'Maximum number of results to return.', required: false }),
    returnDocuments: Property.Checkbox({ displayName: 'Return Documents', required: false, defaultValue: true }),
  },
  async run(context) {
    const { model, query, documents, topN, returnDocuments } = context.propsValue as {
      model: string; query: string; documents: string[]; topN?: number; returnDocuments?: boolean
    }
    const body: Record<string, unknown> = {
      model,
      query,
      documents,
      return_documents: returnDocuments ?? true,
    }
    if (topN !== undefined) body.top_n = topN
    return fireworksRequest(context.auth, INFERENCE_URL, '/rerank', { method: 'POST', body })
  },
})

const generateImage = createAction({
  name: 'generate_image',
  displayName: 'Generate Image',
  description: 'Generate an image with a Fireworks AI image model and return JSON/base64 output when supported.',
  requireAuth: true,
  props: {
    endpointPath: Property.ShortText({
      displayName: 'Endpoint Path',
      description: 'Fireworks image endpoint path from the model docs, for example /v1/workflows/accounts/fireworks/models/flux-1-schnell-fp8/text_to_image.',
      required: true,
    }),
    prompt: Property.LongText({ displayName: 'Prompt', required: true }),
    modelInputs: Property.Json({
      displayName: 'Additional Model Inputs',
      description: 'Optional endpoint-specific JSON fields such as aspect ratio, seed, or safety settings.',
      required: false,
    }),
  },
  async run(context) {
    const { endpointPath, prompt, modelInputs } = context.propsValue as { endpointPath: string; prompt: string; modelInputs?: unknown }
    return fireworksRequest(context.auth, CONTROL_URL, endpointPath, {
      method: 'POST',
      accept: 'application/json',
      body: { prompt, ...jsonObject(modelInputs, 'Additional Model Inputs') },
    })
  },
})

const listModels = createAction({
  name: 'list_models',
  displayName: 'List Models',
  description: 'List Fireworks account models with optional pagination.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', description: 'Fireworks account ID.', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
    filter: Property.ShortText({ displayName: 'Filter', required: false }),
  },
  async run(context) {
    const { accountId, pageSize, pageToken, filter } = context.propsValue as {
      accountId: string; pageSize?: number; pageToken?: string; filter?: string
    }
    return fireworksRequest(context.auth, CONTROL_URL, `/v1/accounts/${encodeURIComponent(accountId)}/models`, {
      query: { pageSize, pageToken, filter },
    })
  },
})

export const fireworksAi = createPiece({
  displayName: 'Fireworks AI',
  description: 'Run language, embedding, reranking, and image models on Fireworks AI',
  logoUrl: 'https://weavz.io/integrations/fireworks-ai.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Fireworks AI API key from the Fireworks dashboard.',
    required: true,
  }),
  actions: [chatCompletion, createEmbedding, rerankDocuments, generateImage, listModels],
  triggers: [],
})
