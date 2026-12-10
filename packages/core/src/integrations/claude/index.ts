import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { resolveFileInput } from '../file-inputs'
import { aiProviderModelProp } from '../ai-model-catalog'

const BASE_URL = 'https://api.anthropic.com/v1'
const ANTHROPIC_VERSION = '2023-06-01'
const DEFAULT_THINKING_TOKENS = 1024

type ClaudeAuthValue = string | {
  secret_text?: string
  apiKey?: string
  props?: ClaudeAuthValue
}

type ClaudeContent =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | { type: 'document'; source: { type: 'base64'; media_type: 'application/pdf'; data: string } }

type ClaudeMessage = {
  role: 'user' | 'assistant'
  content: string | ClaudeContent[]
}

const claudeAuth = PieceAuth.SecretText({
  displayName: 'API Key',
  required: true,
  description: `Follow these instructions to get your Claude API Key:

1. Visit the following website: https://console.anthropic.com/settings/keys.
2. Once on the website, locate and click on the option to obtain your Claude API Key.
`,
})

function getApiKey(auth: unknown): string {
  const authObject = auth && typeof auth === 'object' ? auth as { props?: ClaudeAuthValue } : undefined
  const value = (authObject?.props ?? auth) as ClaudeAuthValue | undefined
  if (typeof value === 'string') return value
  const key = value?.secret_text ?? value?.apiKey
  if (!key) throw new Error('The Claude API key is required.')
  return key
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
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

function removeEmpty(value: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null || entry === '') continue
    if (Array.isArray(entry) && entry.length === 0) continue
    result[key] = entry
  }
  return result
}

async function imageContent(file: unknown): Promise<ClaudeContent> {
  const resolved = await resolveFileInput(file, { defaultMimeType: 'image/jpeg' })
  const mediaType = resolved.mimeType
  if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(mediaType)) {
    throw new Error(`Unsupported Claude image media type: ${mediaType}`)
  }
  return {
    type: 'image',
    source: { type: 'base64', media_type: mediaType, data: resolved.base64 },
  }
}

async function documentOrImageContent(file: unknown): Promise<ClaudeContent> {
  const resolved = await resolveFileInput(file, { defaultMimeType: 'image/jpeg' })
  const mediaType = resolved.mimeType
  if (mediaType === 'application/pdf') {
    return {
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: resolved.base64 },
    }
  }
  return imageContent(resolved)
}

function normalizeMessages(roles: unknown): ClaudeMessage[] {
  const rolesValue = parseJsonValue(roles, [])
  if (!Array.isArray(rolesValue)) return []
  return rolesValue.map((item) => {
    const entry = item as { role?: string; content?: unknown }
    if (entry.role !== 'user' && entry.role !== 'assistant') {
      throw new Error('The only available roles are: [user, assistant]')
    }
    return {
      role: entry.role,
      content: entry.content as string | ClaudeContent[],
    }
  })
}

function textFromClaudeResponse(response: unknown): string {
  const content = (response as { content?: Array<{ type?: string; text?: string }> }).content ?? []
  return content
    .filter(block => block.type === 'text' && typeof block.text === 'string')
    .map(block => block.text!.trim())
    .filter(Boolean)
    .join('\n')
}

function appendQuery(url: string, queryParams?: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (value === undefined || value === null || value === '') continue
    if (Array.isArray(value)) {
      for (const entry of value) params.append(key, String(entry))
    } else {
      params.set(key, String(value))
    }
  }
  const query = params.toString()
  if (!query) return url
  return `${url}${url.includes('?') ? '&' : '?'}${query}`
}

function claudeUrl(pathOrUrl: string, queryParams?: Record<string, unknown>): string {
  const value = pathOrUrl.trim()
  if (!value) throw new Error('Claude API path or URL is required.')
  if (value.startsWith('http://') || value.startsWith('https://')) {
    const parsed = new URL(value)
    const base = new URL(BASE_URL)
    if (parsed.origin !== base.origin || (parsed.pathname !== base.pathname && !parsed.pathname.startsWith(`${base.pathname}/`))) {
      throw new Error('Custom API calls must target the Claude API.')
    }
    return appendQuery(value, queryParams)
  }
  const path = value.startsWith('/') ? value : `/${value}`
  return appendQuery(`${BASE_URL}${path}`, queryParams)
}

async function claudeFetch(apiKey: string, pathOrUrl: string, options: {
  method?: string
  body?: BodyInit
  headers?: Record<string, string>
  queryParams?: Record<string, unknown>
  timeoutMs?: number
  followRedirects?: boolean
}) {
  const controller = options.timeoutMs ? new AbortController() : undefined
  const timeout = options.timeoutMs ? setTimeout(() => controller?.abort(), options.timeoutMs) : undefined
  try {
    return await fetch(claudeUrl(pathOrUrl, options.queryParams), {
      method: options.method ?? 'GET',
      headers: {
        ...options.headers,
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: options.body,
      signal: controller?.signal,
      redirect: options.followRedirects ? 'follow' : 'manual',
    })
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

async function claudeJson(apiKey: string, path: string, body: Record<string, unknown>) {
  const response = await claudeFetch(apiKey, path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    followRedirects: true,
  })

  const text = await response.text()
  const payload = text ? JSON.parse(text) : {}
  if (!response.ok) {
    const error = payload as { error?: { type?: string; message?: string }; type?: string }
    if (response.status === 401 || error.error?.type?.includes('authentication')) {
      throw new Error('Error Occurred: 401. Ensure that your API key is valid.')
    }
    if (response.status === 429 || error.error?.type?.includes('rate_limit')) {
      throw new Error('Error Occurred: 429. Ensure that you have enough tokens on your Anthropic platform.')
    }
    throw new Error(`Claude API error (${response.status}): ${text || response.statusText}`)
  }
  return payload
}

async function postClaudeMessage(apiKey: string, body: Record<string, unknown>) {
  return claudeJson(apiKey, '/messages', body)
}

function schemaFromSimpleFields(fields: unknown): Record<string, unknown> {
  if (!Array.isArray(fields)) throw new Error('Simple schema fields must be an array.')
  const properties: Record<string, unknown> = {}
  const required: string[] = []
  for (const rawField of fields) {
    const field = rawField as { name?: string; description?: string; type?: string; isRequired?: boolean }
    if (!field.name) continue
    const type = ['string', 'number', 'boolean'].includes(String(field.type)) ? field.type : 'string'
    properties[field.name] = removeEmpty({ type, description: field.description })
    if (field.isRequired) required.push(field.name)
  }
  return { type: 'object', properties, required }
}

const askClaudeAction = createAction({
  auth: claudeAuth,
  name: 'ask_claude',
  displayName: 'Ask Claude',
  description: 'Ask Claude anything you want!',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('anthropic', 'language', {
      description: 'The Claude model that will generate the completion. Options refresh from the current model catalog when available.',
    }),
    systemPrompt: Property.LongText({
      displayName: 'System Prompt',
      required: false,
      defaultValue: "You're a helpful assistant.",
    }),
    temperature: Property.Number({
      displayName: 'Temperature',
      required: false,
      description: 'Controls randomness: Lowering results in less random completions. As the temperature approaches zero, the model will become deterministic and repetitive.',
    }),
    maxTokens: Property.Number({
      displayName: 'Maximum Tokens',
      required: false,
      description: "The maximum number of tokens to generate. Requests can use up to 2,048 or 4,096 tokens shared between prompt and completion, don't set the value to maximum and leave some tokens for the input. The exact limit varies by model. (One token is roughly 4 characters for normal English text)",
    }),
    prompt: Property.LongText({
      displayName: 'Question',
      required: true,
    }),
    image: Property.File({
      displayName: 'Image (URL)',
      required: false,
      description: 'URL of image to be used as input for the model.',
    }),
    roles: Property.Json({
      displayName: 'Roles',
      required: false,
      defaultValue: [],
      description: 'Array of roles to specify more accurate response.',
    }),
    thinkingMode: Property.Checkbox({
      displayName: 'Extended Thinking Mode',
      required: false,
      defaultValue: false,
      description: 'Uses claude 3.7 sonnet enhanced reasoning capabilities for complex tasks.',
    }),
    thinkingModeParams: Property.DynamicProperties({
      auth: claudeAuth,
      displayName: '',
      refreshers: ['thinkingMode'],
      required: false,
      props: async ({ auth, thinkingMode }) => {
        if (!auth || !thinkingMode) return {} as any
        return {
          budgetTokens: Property.Number({
            displayName: 'Budget Tokens',
            required: true,
            defaultValue: DEFAULT_THINKING_TOKENS,
            description: 'This parameter determines the maximum number of tokens Claude is allowed to use for its internal reasoning process. Your budget tokens must always be less than the max tokens specified.',
          }),
        }
      },
    }),
  },
  async run({ auth, propsValue }) {
    const rawTemperature = propsValue.temperature as unknown
    const temperature = rawTemperature === undefined || rawTemperature === null || rawTemperature === ''
      ? 0.5
      : Number(rawTemperature)
    if (temperature < 0 || temperature > 1) throw new Error('Temperature must be between 0 and 1.')

    const messages = normalizeMessages(propsValue.roles)
    const content: ClaudeContent[] = [{ type: 'text', text: String(propsValue.prompt ?? '') }]
    if (propsValue.image) content.push(await imageContent(propsValue.image))
    messages.unshift({ role: 'user', content })

    const maxTokens = propsValue.maxTokens ? Number(propsValue.maxTokens) : 1000
    const body: Record<string, unknown> = {
      model: propsValue.thinkingMode ? 'claude-3-7-sonnet-20250219' : (propsValue.model || 'claude-3-haiku-20240307'),
      max_tokens: maxTokens,
      system: propsValue.systemPrompt || 'You are a helpful assistant.',
      messages,
    }

    if (propsValue.thinkingMode) {
      const thinkingParams = propsValue.thinkingModeParams as { budgetTokens?: number } | undefined
      body.thinking = {
        type: 'enabled',
        budget_tokens: thinkingParams?.budgetTokens ?? DEFAULT_THINKING_TOKENS,
      }
    } else {
      body.temperature = temperature
    }

    const response = await postClaudeMessage(getApiKey(auth), body)
    return textFromClaudeResponse(response)
  },
})

const extractStructuredDataAction = createAction({
  auth: claudeAuth,
  name: 'extract-structured-data',
  displayName: 'Extract Structured Data',
  description: 'Extract structured data from provided text,image or PDF.',
  requireAuth: true,
  props: {
    model: aiProviderModelProp('anthropic', 'language', {
      description: 'The Claude model that will generate the structured output. Options refresh from the current model catalog when available.',
    }),
    text: Property.LongText({
      displayName: 'Text',
      description: 'Text to extract structured data from.',
      required: false,
    }),
    image: Property.File({
      displayName: 'Image/PDF',
      description: 'Image or PDF to extract structured data from.',
      required: false,
    }),
    prompt: Property.LongText({
      displayName: 'Guide Prompt',
      description: 'Prompt to guide the AI.',
      defaultValue: 'Extract the following data from the provided data.',
      required: false,
    }),
    mode: Property.StaticDropdown({
      displayName: 'Data Schema Type',
      description: 'For complex schema, you can use advanced mode.',
      required: true,
      defaultValue: 'simple',
      options: {
        disabled: false,
        options: [
          { label: 'Simple', value: 'simple' },
          { label: 'Advanced', value: 'advanced' },
        ],
      },
    }),
    schema: Property.DynamicProperties({
      auth: claudeAuth,
      displayName: 'Data Definition',
      required: true,
      refreshers: ['mode'],
      props: async (propsValue) => {
        const mode = propsValue.mode as 'simple' | 'advanced'
        if (mode === 'advanced') {
          return {
            fields: Property.Json({
              displayName: 'JSON Schema',
              description: 'Learn more about JSON Schema here: https://json-schema.org/learn/getting-started-step-by-step',
              required: true,
              defaultValue: {
                type: 'object',
                properties: { name: { type: 'string' }, age: { type: 'number' } },
                required: ['name'],
              },
            }),
          }
        }
        return {
          fields: Property.Array({
            displayName: 'Data Definition',
            required: true,
            properties: {
              name: Property.ShortText({
                displayName: 'Name',
                description: 'Provide the name of the value you want to extract from the unstructured text. The name should be unique and short.',
                required: true,
              }),
              description: Property.LongText({
                displayName: 'Description',
                description: 'Brief description of the data, this hints for the AI on what to look for',
                required: false,
              }),
              type: Property.StaticDropdown({
                displayName: 'Data Type',
                description: 'Type of parameter.',
                required: true,
                defaultValue: 'string',
                options: {
                  disabled: false,
                  options: [
                    { label: 'Text', value: 'string' },
                    { label: 'Number', value: 'number' },
                    { label: 'Boolean', value: 'boolean' },
                  ],
                },
              }),
              isRequired: Property.Checkbox({
                displayName: 'Fail if Not present?',
                required: true,
                defaultValue: false,
              }),
            },
          }),
        }
      },
    }),
    maxTokens: Property.Number({
      displayName: 'Maximum Tokens',
      required: false,
      description: "The maximum number of tokens to generate. Requests can use up to 2,048 or 4,096 tokens shared between prompt and completion, don't set the value to maximum and leave some tokens for the input. The exact limit varies by model. (One token is roughly 4 characters for normal English text)",
    }),
  },
  async run({ auth, propsValue }) {
    const text = propsValue.text as string | undefined
    if (!text && !propsValue.image) throw new Error('Please provide text or image/PDF to extract data from.')

    const schema = propsValue.schema as { fields?: unknown } | undefined
    const fields = schema?.fields ?? schema
    const inputSchema = propsValue.mode === 'advanced'
      ? fields as Record<string, unknown>
      : schemaFromSimpleFields(fields)

    const messages: ClaudeMessage[] = [
      {
        role: 'user',
        content: String(propsValue.prompt ?? 'Use optical character recognition (OCR) to extract from provided data.'),
      },
    ]

    if (text) messages.push({ role: 'user', content: text })
    if (propsValue.image) messages.push({ role: 'user', content: [await documentOrImageContent(propsValue.image)] })

    const response = await postClaudeMessage(getApiKey(auth), {
      model: propsValue.model || 'claude-3-haiku-20240307',
      messages,
      tools: [
        {
          name: 'extract_structured_data',
          description: 'Extract the following data from the provided data.',
          input_schema: inputSchema,
        },
      ],
      tool_choice: { type: 'tool', name: 'extract_structured_data' },
      max_tokens: propsValue.maxTokens ? Number(propsValue.maxTokens) : 2000,
    })

    const toolUse = ((response as { content?: Array<{ type?: string; input?: unknown }> }).content ?? [])
      .find(block => block.type === 'tool_use')
    if (!toolUse) {
      const textResponse = textFromClaudeResponse(response)
      throw new Error(textResponse || 'Failed to extract structured data from the input.')
    }
    return toolUse.input
  },
})

const customApiCallAction = createAction({
  auth: claudeAuth,
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to a specific endpoint',
  requireAuth: true,
  props: {
    url: Property.ShortText({
      displayName: 'URL or Path',
      description: 'Claude API path such as /messages, or a full https://api.anthropic.com/v1 URL.',
      required: true,
    }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'PUT', value: 'PUT' },
          { label: 'DELETE', value: 'DELETE' },
          { label: 'HEAD', value: 'HEAD' },
        ],
      },
    }),
    headers: Property.Object({
      displayName: 'Headers',
      description: 'Authorization headers are injected automatically from your connection.',
      required: false,
    }),
    queryParams: Property.Object({
      displayName: 'Query Parameters',
      required: false,
    }),
    body_type: Property.StaticDropdown({
      displayName: 'Body Type',
      required: false,
      defaultValue: 'none',
      options: {
        disabled: false,
        options: [
          { label: 'None', value: 'none' },
          { label: 'JSON', value: 'json' },
          { label: 'Form Data', value: 'form_data' },
          { label: 'Raw', value: 'raw' },
        ],
      },
    }),
    body: Property.Json({
      displayName: 'Body',
      required: false,
    }),
    response_is_binary: Property.Checkbox({
      displayName: 'Response is Binary ?',
      description: 'Enable for files like PDFs, images, etc.',
      required: false,
      defaultValue: false,
    }),
    failsafe: Property.Checkbox({
      displayName: 'No Error on Failure',
      required: false,
    }),
    timeout: Property.Number({
      displayName: 'Timeout (in seconds)',
      required: false,
    }),
    followRedirects: Property.Checkbox({
      displayName: 'Follow redirects',
      required: false,
      defaultValue: false,
    }),
  },
  async run({ auth, propsValue }) {
    const bodyType = String(propsValue.body_type ?? 'none')
    const headers = { ...((propsValue.headers as Record<string, string> | undefined) ?? {}) }
    let body: BodyInit | undefined

    if (bodyType === 'json') {
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json'
      body = JSON.stringify(parseJsonValue(propsValue.body, {}))
    } else if (bodyType === 'raw') {
      body = typeof propsValue.body === 'string' ? propsValue.body : JSON.stringify(propsValue.body ?? '')
    } else if (bodyType === 'form_data') {
      const formData = new FormData()
      const fields = parseJsonValue(propsValue.body, {}) as Record<string, unknown>
      for (const [key, value] of Object.entries(fields ?? {})) {
        if (value !== undefined && value !== null) formData.append(key, String(value))
      }
      body = formData
    }

    const response = await claudeFetch(getApiKey(auth), String(propsValue.url), {
      method: String(propsValue.method ?? 'GET'),
      queryParams: propsValue.queryParams as Record<string, unknown> | undefined,
      headers,
      body,
      timeoutMs: propsValue.timeout ? Number(propsValue.timeout) * 1000 : undefined,
      followRedirects: Boolean(propsValue.followRedirects),
    })

    const responseHeaders = Object.fromEntries(response.headers.entries())
    const resultBody = propsValue.response_is_binary
      ? bytesToBase64(new Uint8Array(await response.arrayBuffer()))
      : await response.text().then((text) => {
        const contentType = response.headers.get('content-type') ?? ''
        if (contentType.includes('application/json') && text) {
          try {
            return JSON.parse(text)
          } catch {
            return text
          }
        }
        return text
      })

    const result = { status: response.status, headers: responseHeaders, body: resultBody }
    if (!response.ok && !propsValue.failsafe) {
      throw new Error(`Claude API error (${response.status}): ${typeof resultBody === 'string' ? resultBody : JSON.stringify(resultBody)}`)
    }
    return result
  },
})

export const claude = createPiece({
  displayName: 'Anthropic Claude',
  auth: claudeAuth,
  minimumSupportedRelease: '0.63.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/claude.png',
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  authors: ['dennisrongo', 'kishanprmr'],
  actions: [
    askClaudeAction,
    extractStructuredDataAction,
    customApiCallAction,
  ],
  triggers: [],
})
