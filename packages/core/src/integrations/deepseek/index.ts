import { createPiece, PieceAuth, createAction, Property, StoreScope } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { getSecretText, normalizeJsonObjectInput, runJsonModelWithRetry } from '../ai-json'
import { aiProviderModelProp } from '../ai-model-catalog'

const BASE_URL = 'https://api.deepseek.com'

type ChatRole = 'system' | 'user' | 'assistant'

type ChatMessage = {
  role: ChatRole
  content: string
}

type DeepSeekCompletion = {
  choices?: Array<{
    message?: {
      role?: string
      content?: unknown
    }
  }>
}

const modelProp = aiProviderModelProp('deepseek', 'language', {
  description: 'The DeepSeek model that will generate the completion. Options refresh from the current model catalog when available.',
})

const deepseekAuth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: `Follow these instructions to get your DeepSeek API Key:

1. Visit https://platform.deepseek.com/api_keys.
2. Create or copy your DeepSeek API key.`,
  required: true,
})

function deepseekApiKey(auth: unknown): string {
  return getSecretText(auth, 'DeepSeek')
}

async function deepseekRequest<T>(apiKey: string, path: string, method = 'GET', body?: Record<string, unknown>): Promise<T> {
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
    throw new Error(`DeepSeek API error (${response.status}): ${error}`)
  }
  return response.json() as Promise<T>
}

function parseJsonValue(value: unknown, fallback: unknown): unknown {
  if (value === undefined || value === null || value === '') return fallback
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return fallback
  try {
    return JSON.parse(trimmed)
  } catch {
    return value
  }
}

function normalizeMessages(value: unknown, label: string): ChatMessage[] {
  const parsed = parseJsonValue(value, [])
  if (!Array.isArray(parsed)) {
    throw new Error(`${label} must be an array of role messages.`)
  }
  return parsed.map((item) => {
    const entry = item as { role?: unknown; content?: unknown }
    if (entry.role !== 'system' && entry.role !== 'user' && entry.role !== 'assistant') {
      throw new Error('The only available roles are: [system, user, assistant]')
    }
    if (typeof entry.content !== 'string') {
      throw new Error('DeepSeek role message content must be a string.')
    }
    return {
      role: entry.role,
      content: entry.content,
    }
  })
}

function completionText(response: DeepSeekCompletion): string {
  const content = response.choices?.[0]?.message?.content
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('DeepSeek returned an empty completion.')
  }
  return content.trim()
}

async function createChatCompletion(input: {
  apiKey: string
  model: string
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  topP?: number
  frequencyPenalty?: number
  presencePenalty?: number
  responseFormat?: 'text' | 'json_object'
}): Promise<string> {
  const body: Record<string, unknown> = {
    model: input.model,
    messages: input.messages,
    response_format: { type: input.responseFormat === 'json_object' ? 'json_object' : 'text' },
  }
  if (input.temperature !== undefined) body.temperature = input.temperature
  if (input.maxTokens !== undefined) body.max_tokens = input.maxTokens
  if (input.topP !== undefined) body.top_p = input.topP
  if (input.frequencyPenalty !== undefined) body.frequency_penalty = input.frequencyPenalty
  if (input.presencePenalty !== undefined) body.presence_penalty = input.presencePenalty

  const response = await deepseekRequest<DeepSeekCompletion>(input.apiKey, '/chat/completions', 'POST', body)
  return completionText(response)
}

const askDeepseekAction = createAction({
  name: 'ask_deepseek',
  displayName: 'Ask DeepSeek',
  description: 'Ask DeepSeek anything you want.',
  requireAuth: true,
  props: {
    model: modelProp,
    prompt: Property.LongText({
      displayName: 'Question',
      required: true,
    }),
    frequencyPenalty: Property.Number({
      displayName: 'Frequency Penalty',
      required: false,
      description: "Number between -2.0 and 2.0. Positive values penalize new tokens based on their existing frequency.",
      defaultValue: 0,
    }),
    maxTokens: Property.Number({
      displayName: 'Maximum Tokens',
      required: true,
      description: 'The maximum number of tokens to generate. Possible values are between 1 and 8192.',
      defaultValue: 4096,
    }),
    presencePenalty: Property.Number({
      displayName: 'Presence Penalty',
      required: false,
      description: "Number between -2.0 and 2.0. Positive values penalize new tokens based on whether they appear in the text so far.",
      defaultValue: 0,
    }),
    responseFormat: Property.StaticDropdown({
      displayName: 'Response Format',
      description: 'Use JSON when your prompt explicitly asks DeepSeek to produce JSON.',
      required: true,
      defaultValue: 'text',
      options: {
        options: [
          { label: 'Text', value: 'text' },
          { label: 'JSON', value: 'json_object' },
        ],
      },
    }),
    temperature: Property.Number({
      displayName: 'Temperature',
      required: false,
      description: 'Controls randomness. Between 0 and 2.',
      defaultValue: 1,
    }),
    topP: Property.Number({
      displayName: 'Top P',
      required: false,
      description: 'Nucleus sampling. Use either top_p or temperature for most runs.',
      defaultValue: 1,
    }),
    memoryKey: Property.ShortText({
      displayName: 'Memory Key',
      description: 'A memory key that keeps chat history shared across runs. Leave empty for stateless calls.',
      required: false,
    }),
    roles: Property.Json({
      displayName: 'Roles',
      required: false,
      description: 'Array of role messages for system, user, or assistant context.',
      defaultValue: [
        { role: 'system', content: 'You are a helpful assistant.' },
      ],
    }),
  },
  async run(context) {
    const {
      model,
      prompt,
      frequencyPenalty,
      maxTokens,
      presencePenalty,
      responseFormat,
      temperature,
      topP,
      memoryKey,
      roles,
    } = context.propsValue as unknown as {
      model: string
      prompt: string
      frequencyPenalty?: number
      maxTokens?: number
      presencePenalty?: number
      responseFormat?: 'text' | 'json_object'
      temperature?: number
      topP?: number
      memoryKey?: string
      roles?: unknown
    }

    if (temperature !== undefined && (temperature < 0 || temperature > 2)) {
      throw new Error('temperature must be between 0 and 2.')
    }
    if (memoryKey && memoryKey.length > 128) {
      throw new Error('memoryKey must be 128 characters or fewer.')
    }

    const apiKey = deepseekApiKey(context.auth)
    const roleMessages = normalizeMessages(roles, 'roles')
    const storedHistory = memoryKey
      ? normalizeMessages(await context.store.get(memoryKey, StoreScope.PROJECT), 'stored memory')
      : []
    const messageHistory: ChatMessage[] = [
      ...storedHistory,
      { role: 'user', content: prompt },
    ]

    const content = await createChatCompletion({
      apiKey,
      model,
      messages: [...roleMessages, ...messageHistory],
      temperature,
      maxTokens,
      topP,
      frequencyPenalty,
      presencePenalty,
      responseFormat,
    })

    if (memoryKey) {
      await context.store.put(memoryKey, [
        ...messageHistory,
        { role: 'assistant', content },
      ], StoreScope.PROJECT)
    }

    return content
  },
})

const askJsonAction = createAction({
  name: 'ask_json',
  displayName: 'Ask JSON',
  description: 'Ask DeepSeek for structured JSON and return a parsed JSON value with raw text metadata.',
  requireAuth: true,
  props: {
    model: modelProp,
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
    maxTokens: Property.Number({
      displayName: 'Maximum Tokens',
      description: 'The maximum number of tokens to generate.',
      required: false,
      defaultValue: 4096,
    }),
  },
  async run(context) {
    const { model, prompt, schema, instructions, temperature, maxTokens } = context.propsValue as unknown as {
      model: string
      prompt: string
      schema?: unknown
      instructions?: string
      temperature?: number
      maxTokens?: number
    }
    if (temperature !== undefined && (temperature < 0 || temperature > 2)) {
      throw new Error('temperature must be between 0 and 2.')
    }

    const apiKey = deepseekApiKey(context.auth)
    const schemaObject = normalizeJsonObjectInput(schema, 'schema')

    return runJsonModelWithRetry({
      prompt,
      schema: schemaObject,
      instructions,
      producedBy: 'deepseek.ask_json',
      call: async (jsonPrompt) => createChatCompletion({
        apiKey,
        model,
        messages: [
          { role: 'system', content: 'You return only valid JSON.' },
          { role: 'user', content: jsonPrompt },
        ],
        temperature,
        maxTokens,
        responseFormat: 'json_object',
      }),
    })
  },
})

export const deepseek = createPiece({
  displayName: 'DeepSeek',
  description: 'DeepSeek models for chat completions and structured JSON generation',
  logoUrl: 'https://cdn.activepieces.com/pieces/deepseek.png',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  auth: deepseekAuth,
  minimumSupportedRelease: '0.36.1',
  actions: [askDeepseekAction, askJsonAction],
  triggers: [],
})
