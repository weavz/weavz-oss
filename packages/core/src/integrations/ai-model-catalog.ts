import { PieceAuth, Property } from '@activepieces/pieces-framework'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createXai } from '@ai-sdk/xai'

interface ModelData {
  id: string
  name: string
  family?: string
  reasoning?: boolean
  modalities?: { input: string[]; output: string[] }
  knowledge?: string
  release_date?: string
  supportedKinds?: AiModelKind[]
  deprecated?: boolean
}

type ModelOption = { label: string; value: string }
export type AiModelKind = 'language' | 'embedding' | 'image' | 'audio' | 'video' | 'rerank' | 'any'

interface ModelsCache {
  data: Record<string, Record<string, ModelData>> | null
  timestamp: number
}

interface ModelOptionsCacheEntry {
  options: ModelOption[]
  timestamp: number
}

const modelsCache: ModelsCache = {
  data: null,
  timestamp: 0,
}

const modelOptionsCache = new Map<string, ModelOptionsCacheEntry>()
const CACHE_TTL_MS = 60 * 60 * 1000

export const AI_PROVIDER_OPTIONS = [
  { label: 'OpenAI', value: 'openai' },
  { label: 'Anthropic', value: 'anthropic' },
  { label: 'Google AI', value: 'google' },
  { label: 'xAI', value: 'xai' },
] as const

export const FALLBACK_MODEL_OPTIONS: Record<string, Array<{ label: string; value: string }>> = {
  openai: [
    { label: 'GPT-4o', value: 'gpt-4o' },
    { label: 'GPT-4o mini', value: 'gpt-4o-mini' },
    { label: 'GPT-4.1', value: 'gpt-4.1' },
    { label: 'o4 mini', value: 'o4-mini' },
    { label: 'o3', value: 'o3' },
  ],
  anthropic: [
    { label: 'Claude 3.5 Sonnet Latest', value: 'claude-3-5-sonnet-latest' },
    { label: 'Claude 3.5 Haiku Latest', value: 'claude-3-5-haiku-latest' },
    { label: 'Claude 3 Opus Latest', value: 'claude-3-opus-latest' },
  ],
  google: [
    { label: 'Gemini 2.0 Flash', value: 'gemini-2.0-flash' },
    { label: 'Gemini 1.5 Pro', value: 'gemini-1.5-pro' },
    { label: 'Gemini 2.5 Pro', value: 'gemini-2.5-pro' },
    { label: 'Gemini 2.5 Flash', value: 'gemini-2.5-flash' },
    { label: 'Gemini 1.5 Flash', value: 'gemini-1.5-flash' },
  ],
  xai: [
    { label: 'Grok 4.20 Non-Reasoning', value: 'grok-4.20-non-reasoning' },
    { label: 'Grok 4.20 Reasoning', value: 'grok-4.20-reasoning' },
    { label: 'Grok 3', value: 'grok-3' },
    { label: 'Grok 3 mini', value: 'grok-3-mini' },
    { label: 'Grok 2 Vision', value: 'grok-2-vision-1212' },
  ],
  mistral: [
    { label: 'Mistral Large', value: 'mistral-large-latest' },
    { label: 'Mistral Medium', value: 'mistral-medium-latest' },
    { label: 'Mistral Small', value: 'mistral-small-latest' },
  ],
  cohere: [
    { label: 'Command A', value: 'command-a-03-2025' },
    { label: 'Command R+', value: 'command-r-plus' },
    { label: 'Command R', value: 'command-r' },
  ],
  deepseek: [
    { label: 'DeepSeek Reasoner', value: 'deepseek-reasoner' },
    { label: 'DeepSeek Chat', value: 'deepseek-chat' },
  ],
  'together-ai': [
    { label: 'Llama 3.3 70B', value: 'meta-llama/Llama-3.3-70B-Instruct-Turbo' },
    { label: 'Meta Llama 3.1 70B', value: 'meta-llama/Meta-Llama-3.1-70B-Instruct-Turbo' },
    { label: 'Qwen 2.5 72B', value: 'Qwen/Qwen2.5-72B-Instruct-Turbo' },
  ],
  'open-router': [
    { label: 'OpenAI GPT-4.1', value: 'openai/gpt-4.1' },
    { label: 'Anthropic Claude 3.5 Sonnet', value: 'anthropic/claude-3.5-sonnet' },
    { label: 'Google Gemini 2.5 Pro', value: 'google/gemini-2.5-pro' },
    { label: 'DeepSeek Chat', value: 'deepseek/deepseek-chat' },
  ],
  'fireworks-ai': [
    { label: 'Llama 3.3 70B Instruct', value: 'accounts/fireworks/models/llama-v3p3-70b-instruct' },
    { label: 'Qwen3 Coder 480B', value: 'accounts/fireworks/models/qwen3-coder-480b-a35b-instruct' },
    { label: 'DeepSeek V3', value: 'accounts/fireworks/models/deepseek-v3' },
  ],
}

const FALLBACK_EMBEDDING_MODEL_OPTIONS: Record<string, ModelOption[]> = {
  openai: [
    { label: 'Text Embedding 3 Small', value: 'text-embedding-3-small' },
    { label: 'Text Embedding 3 Large', value: 'text-embedding-3-large' },
  ],
  google: [
    { label: 'Gemini Embedding', value: 'gemini-embedding-001' },
    { label: 'Text Embedding 004', value: 'text-embedding-004' },
  ],
  mistral: [
    { label: 'Mistral Embed', value: 'mistral-embed' },
  ],
  cohere: [
    { label: 'Embed v4.0', value: 'embed-v4.0' },
    { label: 'Embed English v3.0', value: 'embed-english-v3.0' },
    { label: 'Embed Multilingual v3.0', value: 'embed-multilingual-v3.0' },
  ],
  'together-ai': [
    { label: 'Together M2-BERT Retrieval', value: 'togethercomputer/m2-bert-80M-8k-retrieval' },
  ],
}

const FALLBACK_IMAGE_MODEL_OPTIONS: Record<string, ModelOption[]> = {
  openai: [
    { label: 'GPT Image 1', value: 'gpt-image-1' },
    { label: 'DALL-E 3', value: 'dall-e-3' },
  ],
  google: [
    { label: 'Nano Banana', value: 'gemini-2.5-flash-image' },
    { label: 'Imagen 4', value: 'imagen-4.0-generate-001' },
  ],
  xai: [
    { label: 'Grok 2 Image', value: 'grok-2-image' },
  ],
}

const FALLBACK_AUDIO_MODEL_OPTIONS: Record<string, ModelOption[]> = {
  openai: [
    { label: 'GPT-4o Realtime Preview', value: 'gpt-4o-realtime-preview' },
    { label: 'GPT-4o mini TTS', value: 'gpt-4o-mini-tts' },
    { label: 'Whisper 1', value: 'whisper-1' },
  ],
  google: [
    { label: 'Gemini 2.5 Flash TTS Preview', value: 'gemini-2.5-flash-preview-tts' },
  ],
}

const FALLBACK_VIDEO_MODEL_OPTIONS: Record<string, ModelOption[]> = {
  openai: [
    { label: 'Sora', value: 'sora' },
  ],
  google: [
    { label: 'Veo 3.1 Generate Preview', value: 'veo-3.1-generate-preview' },
    { label: 'Veo 3.1 Lite Generate Preview', value: 'veo-3.1-lite-generate-preview' },
    { label: 'Veo 2 Generate', value: 'veo-2.0-generate-001' },
  ],
}

const FALLBACK_RERANK_MODEL_OPTIONS: Record<string, ModelOption[]> = {
  cohere: [
    { label: 'Rerank v3.5', value: 'rerank-v3.5' },
    { label: 'Rerank English v3.0', value: 'rerank-english-v3.0' },
    { label: 'Rerank Multilingual v3.0', value: 'rerank-multilingual-v3.0' },
  ],
  'fireworks-ai': [
    { label: 'Qwen3 Reranker 8B', value: 'accounts/fireworks/models/qwen3-reranker-8b' },
  ],
}

const FALLBACK_MODEL_OPTIONS_BY_KIND: Record<AiModelKind, Record<string, ModelOption[]>> = {
  language: FALLBACK_MODEL_OPTIONS,
  embedding: FALLBACK_EMBEDDING_MODEL_OPTIONS,
  image: FALLBACK_IMAGE_MODEL_OPTIONS,
  audio: FALLBACK_AUDIO_MODEL_OPTIONS,
  video: FALLBACK_VIDEO_MODEL_OPTIONS,
  rerank: FALLBACK_RERANK_MODEL_OPTIONS,
  any: FALLBACK_MODEL_OPTIONS,
}

const MODELS_DEV_PROVIDER_ALIASES: Record<string, string> = {
  'together-ai': 'togetherai',
  together: 'togetherai',
  'open-router': 'openrouter',
  anthropic: 'anthropic',
  claude: 'anthropic',
  gemini: 'google',
  'google-gemini': 'google',
}

const NON_LANGUAGE_MODEL_RE = /\b(?:audio|embedding|image|moderation|speech|transcrib|tts|video|whisper)\b/i
const EMBEDDING_MODEL_RE = /\b(?:embed|embedding|retrieval)\b/i
const IMAGE_MODEL_RE = /\b(?:dall[- ]?e|gpt[- ]?image|image|imagen|nano banana|flux)\b/i
const AUDIO_MODEL_RE = /\b(?:audio|speech|transcrib|tts|whisper|realtime)\b/i
const VIDEO_MODEL_RE = /\b(?:video|sora|veo)\b/i
const RERANK_MODEL_RE = /\brerank\b/i

async function fetchModelsData(): Promise<Record<string, Record<string, ModelData>>> {
  const now = Date.now()
  if (modelsCache.data && now - modelsCache.timestamp < CACHE_TTL_MS) return modelsCache.data

  try {
    const response = await fetch('https://models.dev/api.json')
    if (!response.ok) throw new Error(`HTTP ${response.status}`)

    const data = (await response.json()) as Record<
      string,
      { models?: Record<string, ModelData>; name?: string }
    >

    const modelsByProvider: Record<string, Record<string, ModelData>> = {}
    for (const [providerId, providerData] of Object.entries(data)) {
      if (providerData.models) modelsByProvider[providerId] = providerData.models
    }

    modelsCache.data = modelsByProvider
    modelsCache.timestamp = now
    return modelsByProvider
  } catch (error) {
    console.error('Failed to fetch models from models.dev:', error)
    return modelsCache.data || {}
  }
}

export const aiProviderProp = Property.StaticDropdown({
  displayName: 'Provider',
  description: 'AI provider to use',
  required: true,
  options: { options: [...AI_PROVIDER_OPTIONS] },
  defaultValue: 'openai',
})

export const aiApiKeyProp = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'API key for the selected provider',
  required: true,
})

function modelsDevProviderId(provider: string): string {
  return MODELS_DEV_PROVIDER_ALIASES[provider] || provider
}

function fallbackModelOptions(provider: string, kind: AiModelKind): ModelOption[] {
  const byKind = FALLBACK_MODEL_OPTIONS_BY_KIND[kind] || FALLBACK_MODEL_OPTIONS
  return byKind[provider] || byKind[modelsDevProviderId(provider)] || FALLBACK_MODEL_OPTIONS[provider] || FALLBACK_MODEL_OPTIONS.openai
}

export function defaultModel(provider: string, kind: AiModelKind = 'language'): string {
  return fallbackModelOptions(provider, kind)[0]?.value || FALLBACK_MODEL_OPTIONS.openai[0].value
}

function modalityIncludes(model: ModelData, side: 'input' | 'output', modality: string): boolean {
  return !!model.modalities?.[side]?.includes(modality)
}

function modelMatches(regex: RegExp, id: string, model: ModelData): boolean {
  return regex.test(id) || regex.test(model.name || '')
}

function isModelOptionForKind(id: string, model: ModelData, kind: AiModelKind): boolean {
  if (model.deprecated) return false
  if (kind === 'any') return true
  if (model.supportedKinds?.length) return model.supportedKinds.includes(kind)
  if (kind === 'language') {
    if (NON_LANGUAGE_MODEL_RE.test(id) || NON_LANGUAGE_MODEL_RE.test(model.name || '')) return false
    if (model.modalities?.output?.length && !modalityIncludes(model, 'output', 'text')) return false
    return true
  }
  if (kind === 'embedding') {
    return modelMatches(EMBEDDING_MODEL_RE, id, model) || modalityIncludes(model, 'output', 'embedding')
  }
  if (kind === 'image') {
    return modalityIncludes(model, 'output', 'image') || modelMatches(IMAGE_MODEL_RE, id, model)
  }
  if (kind === 'audio') {
    return modalityIncludes(model, 'output', 'audio') || modelMatches(AUDIO_MODEL_RE, id, model)
  }
  if (kind === 'video') {
    return modalityIncludes(model, 'output', 'video') || modelMatches(VIDEO_MODEL_RE, id, model)
  }
  if (kind === 'rerank') {
    return modelMatches(RERANK_MODEL_RE, id, model)
  }
  return false
}

function releaseDateValue(model: ModelData): number {
  return model.release_date ? Date.parse(model.release_date) || 0 : 0
}

function dedupeModelOptions(options: ModelOption[]): ModelOption[] {
  const seen = new Set<string>()
  const result: ModelOption[] = []
  for (const option of options) {
    if (seen.has(option.value)) continue
    seen.add(option.value)
    result.push(option)
  }
  return result
}

function authApiKey(auth: unknown): string | undefined {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return undefined
  const record = auth as Record<string, unknown>
  for (const key of ['apiKey', 'api_key', 'secret_text']) {
    if (typeof record[key] === 'string' && record[key].trim()) return record[key].trim()
  }
  if (record.props && typeof record.props === 'object' && !Array.isArray(record.props)) {
    const props = record.props as Record<string, unknown>
    for (const key of ['apiKey', 'api_key', 'secret_text']) {
      if (typeof props[key] === 'string' && props[key].trim()) return props[key].trim()
    }
  }
  return undefined
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function cachedModelOptions(cacheKey: string, fetcher: () => Promise<ModelOption[]>): Promise<ModelOption[]> {
  const now = Date.now()
  const cached = modelOptionsCache.get(cacheKey)
  if (cached && now - cached.timestamp < CACHE_TTL_MS) return cached.options

  const options = await fetcher()
  modelOptionsCache.set(cacheKey, { options, timestamp: now })
  return options
}

async function fetchJson(url: string, headers?: Record<string, string>): Promise<unknown> {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      ...headers,
    },
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

function modelDataFromOption(id: string, name?: string, releaseDate?: string, extra: Partial<ModelData> = {}): ModelData {
  return {
    id,
    name: name || id,
    release_date: releaseDate,
    ...extra,
  }
}

function modelOptionsFromData(models: ModelData[], kind: AiModelKind): ModelOption[] {
  return dedupeModelOptions(models
    .filter((model) => isModelOptionForKind(model.id, model, kind))
    .map((model) => ({
      label: model.name || model.id,
      value: model.id,
      releaseDate: releaseDateValue(model),
    }))
    .sort((a, b) => {
      if (a.releaseDate !== b.releaseDate) return b.releaseDate - a.releaseDate
      return a.label.localeCompare(b.label)
    })
    .map(({ label, value }) => ({ label, value })))
}

async function openAiModelOptions(apiKey: string, kind: AiModelKind): Promise<ModelOption[]> {
  return openAiCompatibleModelOptions('https://api.openai.com/v1/models', apiKey, kind)
}

async function openAiCompatibleModelOptions(url: string, apiKey: string, kind: AiModelKind): Promise<ModelOption[]> {
  const data = await fetchJson(url, {
    Authorization: `Bearer ${apiKey}`,
  }) as { data?: Array<{ id?: string; created?: number }> }
  const models = (data.data || [])
    .filter((model) => typeof model.id === 'string' && model.id)
    .map((model) => modelDataFromOption(model.id!, model.id, model.created ? new Date(model.created * 1000).toISOString() : undefined))
  return modelOptionsFromData(models, kind)
}

function googleKindsFromGenerationMethods(id: string, name: string | undefined, methods: string[] | undefined): AiModelKind[] | undefined {
  if (!methods?.length) return undefined
  const kinds = new Set<AiModelKind>()
  if (methods.includes('embedContent') || methods.includes('batchEmbedContents')) kinds.add('embedding')
  if (methods.includes('generateContent') || methods.includes('streamGenerateContent')) kinds.add('language')
  if (methods.includes('predictLongRunning') || methods.includes('generateVideos')) kinds.add('video')
  if (IMAGE_MODEL_RE.test(id) || IMAGE_MODEL_RE.test(name || '')) kinds.add('image')
  if (AUDIO_MODEL_RE.test(id) || AUDIO_MODEL_RE.test(name || '')) kinds.add('audio')
  if (VIDEO_MODEL_RE.test(id) || VIDEO_MODEL_RE.test(name || '')) kinds.add('video')
  return kinds.size > 0 ? [...kinds] : undefined
}

async function googleModelOptions(apiKey: string, kind: AiModelKind): Promise<ModelOption[]> {
  const data = await fetchJson('https://generativelanguage.googleapis.com/v1beta/models', {
    'x-goog-api-key': apiKey,
  }) as { models?: Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }> }
  const models = (data.models || [])
    .filter((model) => typeof model.name === 'string' && model.name)
    .map((model) => {
      const id = model.name!.replace(/^models\//, '')
      const supportedKinds = googleKindsFromGenerationMethods(id, model.displayName || id, model.supportedGenerationMethods)
      return modelDataFromOption(id, model.displayName || id, undefined, supportedKinds ? { supportedKinds } : {})
    })
  return modelOptionsFromData(models, kind)
}

async function anthropicModelOptions(apiKey: string, kind: AiModelKind): Promise<ModelOption[]> {
  const data = await fetchJson('https://api.anthropic.com/v1/models', {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
  }) as { data?: Array<{ id?: string; display_name?: string; created_at?: string }> }
  const models = (data.data || [])
    .filter((model) => typeof model.id === 'string' && model.id)
    .map((model) => modelDataFromOption(model.id!, model.display_name || model.id, model.created_at))
  return modelOptionsFromData(models, kind)
}

async function mistralModelOptions(apiKey: string, kind: AiModelKind): Promise<ModelOption[]> {
  const data = await fetchJson('https://api.mistral.ai/v1/models', {
    Authorization: `Bearer ${apiKey}`,
  }) as { data?: Array<{ id?: string; name?: string; created?: number }> }
  const models = (data.data || [])
    .filter((model) => typeof model.id === 'string' && model.id)
    .map((model) => modelDataFromOption(model.id!, model.name || model.id, model.created ? new Date(model.created * 1000).toISOString() : undefined))
  return modelOptionsFromData(models, kind)
}

async function deepSeekModelOptions(apiKey: string, kind: AiModelKind): Promise<ModelOption[]> {
  const data = await fetchJson('https://api.deepseek.com/models', {
    Authorization: `Bearer ${apiKey}`,
  }) as { data?: Array<{ id?: string }> }
  const models = (data.data || [])
    .filter((model) => typeof model.id === 'string' && model.id)
    .map((model) => modelDataFromOption(model.id!, model.id))
  return modelOptionsFromData(models, kind)
}

async function togetherModelOptions(apiKey: string, kind: AiModelKind): Promise<ModelOption[]> {
  const data = await fetchJson('https://api.together.xyz/v1/models', {
    Authorization: `Bearer ${apiKey}`,
  })
  const rows = Array.isArray(data)
    ? data
    : ((data as { data?: unknown[] })?.data || [])
  const models = rows
    .filter((model): model is Record<string, unknown> => !!model && typeof model === 'object' && !Array.isArray(model))
    .map((model) => {
      const id = String(model.id || model.name || model.model || '')
      return id ? modelDataFromOption(id, String(model.display_name || model.displayName || model.name || id)) : null
    })
    .filter((model): model is ModelData => !!model)
  return modelOptionsFromData(models, kind)
}

function cohereKindsFromEndpoints(endpoints: unknown): AiModelKind[] {
  const values = Array.isArray(endpoints)
    ? endpoints.map((endpoint) => String(endpoint).toLowerCase())
    : []
  const kinds = new Set<AiModelKind>()
  if (values.some((endpoint) => endpoint === 'chat' || endpoint === 'generate')) kinds.add('language')
  if (values.includes('embed')) kinds.add('embedding')
  if (values.includes('rerank')) kinds.add('rerank')
  return [...kinds]
}

function cohereEndpointForKind(kind: AiModelKind): string | undefined {
  if (kind === 'language') return 'chat'
  if (kind === 'embedding') return 'embed'
  if (kind === 'rerank') return 'rerank'
  return undefined
}

async function cohereModelOptions(apiKey: string, kind: AiModelKind): Promise<ModelOption[]> {
  const endpoint = cohereEndpointForKind(kind)
  const models: ModelData[] = []
  let pageToken: string | undefined
  let pages = 0

  do {
    const url = new URL('https://api.cohere.com/v1/models')
    url.searchParams.set('page_size', '1000')
    if (endpoint) url.searchParams.set('endpoint', endpoint)
    if (pageToken) url.searchParams.set('page_token', pageToken)

    const data = await fetchJson(url.toString(), {
      Authorization: `Bearer ${apiKey}`,
    }) as {
      models?: Array<{
        name?: string
        display_name?: string
        displayName?: string
        endpoints?: string[]
        is_deprecated?: boolean
        deprecated?: boolean
      }>
      next_page_token?: string
    }

    for (const model of data.models || []) {
      if (!model.name) continue
      const supportedKinds = cohereKindsFromEndpoints(model.endpoints)
      models.push(modelDataFromOption(model.name, model.display_name || model.displayName || model.name, undefined, {
        supportedKinds: supportedKinds.length > 0 ? supportedKinds : undefined,
        deprecated: model.is_deprecated || model.deprecated,
      }))
    }

    pageToken = data.next_page_token
    pages += 1
  } while (pageToken && pages < 10)

  return modelOptionsFromData(models, kind)
}

function fireworksKindsFromModel(id: string): AiModelKind[] | undefined {
  const kinds = new Set<AiModelKind>()
  const lowerId = id.toLowerCase()
  if (EMBEDDING_MODEL_RE.test(lowerId)) kinds.add('embedding')
  if (RERANK_MODEL_RE.test(lowerId)) kinds.add('rerank')
  if (IMAGE_MODEL_RE.test(lowerId)) kinds.add('image')
  if (AUDIO_MODEL_RE.test(lowerId)) kinds.add('audio')
  if (VIDEO_MODEL_RE.test(lowerId)) kinds.add('video')
  if (kinds.size === 0) kinds.add('language')
  return [...kinds]
}

async function fireworksModelOptions(apiKey: string, kind: AiModelKind): Promise<ModelOption[]> {
  try {
    return await openAiCompatibleModelOptions('https://api.fireworks.ai/inference/v1/models', apiKey, kind)
  } catch {
    return []
  }
}

async function openRouterModelOptions(kind: AiModelKind): Promise<ModelOption[]> {
  const data = await fetchJson('https://openrouter.ai/api/v1/models') as { data?: Array<{ id?: string; name?: string; created?: number }> }
  const models = (data.data || [])
    .filter((model) => typeof model.id === 'string' && model.id)
    .map((model) => modelDataFromOption(model.id!, model.name || model.id, model.created ? new Date(model.created * 1000).toISOString() : undefined))
  return modelOptionsFromData(models, kind)
}

async function xAiModelOptions(apiKey: string, kind: AiModelKind): Promise<ModelOption[]> {
  return openAiCompatibleModelOptions('https://api.x.ai/v1/models', apiKey, kind)
}

async function providerApiModelOptions(provider: string, kind: AiModelKind, auth?: unknown): Promise<ModelOption[]> {
  try {
    if (provider === 'open-router') {
      return cachedModelOptions(`${provider}:${kind}:public-api`, () => openRouterModelOptions(kind))
    }

    const apiKey = authApiKey(auth)
    if (!apiKey) return []
    const cacheIdentity = await sha256Hex(`${provider}:${apiKey}`)
    const cacheKey = `${provider}:${kind}:provider-api:${cacheIdentity}`
    return cachedModelOptions(cacheKey, async () => {
      switch (provider) {
        case 'openai':
          return openAiModelOptions(apiKey, kind)
        case 'google':
        case 'google-gemini':
          return googleModelOptions(apiKey, kind)
        case 'anthropic':
        case 'claude':
          return anthropicModelOptions(apiKey, kind)
        case 'mistral':
          return mistralModelOptions(apiKey, kind)
        case 'cohere':
          return cohereModelOptions(apiKey, kind)
        case 'deepseek':
          return deepSeekModelOptions(apiKey, kind)
        case 'together-ai':
          return togetherModelOptions(apiKey, kind)
        case 'fireworks-ai':
          return fireworksModelOptions(apiKey, kind)
        case 'xai':
          return xAiModelOptions(apiKey, kind)
        default:
          return []
      }
    })
  } catch (error) {
    console.error(`Failed to fetch ${provider} models from provider API:`, error)
    return []
  }
}

export async function providerModelOptions(provider: string, kind: AiModelKind = 'language', auth?: unknown): Promise<ModelOption[]> {
  const providerApiOptions = await providerApiModelOptions(provider, kind, auth)
  if (providerApiOptions.length > 0) return providerApiOptions

  const providerId = modelsDevProviderId(provider)
  const allModels = await fetchModelsData()
  const providerModels = allModels[providerId] || {}
  const optionsList = Object.entries(providerModels)
    .filter(([id, model]) => isModelOptionForKind(id, model, kind))
    .map(([id, model]) => ({
      label: model.name || id,
      value: id,
      releaseDate: releaseDateValue(model),
    }))
    .sort((a, b) => {
      if (a.releaseDate !== b.releaseDate) return b.releaseDate - a.releaseDate
      const aHasVersion = /\d{4}-\d{2}/.test(a.value)
      const bHasVersion = /\d{4}-\d{2}/.test(b.value)

      if (aHasVersion && bHasVersion) return b.value.localeCompare(a.value)
      if (aHasVersion) return -1
      if (bHasVersion) return 1
      return a.label.localeCompare(b.label)
    })
    .map(({ label, value }) => ({ label, value }))

  return optionsList.length > 0
    ? optionsList
    : fallbackModelOptions(provider, kind)
}

// @ts-expect-error - ActivePieces Property.Dropdown type definitions are overly complex
export const aiModelProp = Property.Dropdown({
  displayName: 'Model',
  description: 'Choose a model for the selected provider.',
  required: true,
  refreshers: ['provider'],
  async options({ auth }) {
    const authData = auth as unknown as Record<string, unknown>
    const provider = (authData?.provider as string) || 'openai'
    return {
      disabled: false,
      options: await providerModelOptions(provider, 'language', auth),
    }
  },
})

// ActivePieces' CustomAuth typings only admit static dropdowns, but Weavz hosted-connect
// renders dynamic DROPDOWN auth props and resolves their options through /connect/options.
export const aiModelAuthProp = aiModelProp as any

export function aiProviderModelProp(provider: string, kind: AiModelKind = 'language', options: {
  displayName?: string
  description?: string
  required?: boolean
  defaultValue?: string
} = {}) {
  // @ts-expect-error - ActivePieces Property.Dropdown type definitions are overly complex
  return Property.Dropdown({
    displayName: options.displayName ?? 'Model',
    description: options.description ?? `Choose a ${provider} ${kind === 'any' ? '' : `${kind} `}model. Options refresh from provider APIs or the cached online model catalog when available.`,
    required: options.required ?? true,
    ...(options.defaultValue !== undefined ? { defaultValue: options.defaultValue } : {}),
    refreshers: [],
    async options({ auth }) {
      return {
        disabled: false,
        options: await providerModelOptions(provider, kind, auth),
      }
    },
  })
}

export function getAiSdkModel(provider: string, apiKey: string, model?: string) {
  const resolvedModel = model || defaultModel(provider)
  switch (provider) {
    case 'openai':
      return createOpenAI({ apiKey })(resolvedModel)
    case 'anthropic':
      return createAnthropic({ apiKey })(resolvedModel)
    case 'google':
      return createGoogleGenerativeAI({ apiKey })(resolvedModel)
    case 'xai':
      return createXai({ apiKey })(resolvedModel)
    default:
      throw new Error(`Unknown provider: ${provider}`)
  }
}
