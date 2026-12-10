import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

const BASE_URL = 'https://api.wolframalpha.com'

type QueryMode = 'full' | 'short' | 'spoken'

function appId(auth: unknown): string {
  if (typeof auth === 'string') return auth
  if (auth && typeof auth === 'object') {
    const value = auth as Record<string, unknown>
    if (typeof value.secret_text === 'string') return value.secret_text
  }
  throw new Error('Wolfram AppID is missing')
}

function stableHash(value: string): string {
  let hash = 5381
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash) + value.charCodeAt(index)
    hash >>>= 0
  }
  return hash.toString(36)
}

function appendParams(path: string, params: Record<string, unknown>): string {
  const query = new URLSearchParams()
  for (const [key, rawValue] of Object.entries(params)) {
    if (rawValue === undefined || rawValue === null || rawValue === '') continue
    if (Array.isArray(rawValue)) {
      for (const value of rawValue) query.append(key, String(value))
    } else {
      query.set(key, String(rawValue))
    }
  }
  const qs = query.toString()
  if (!qs) return path
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`
}

async function wolframRequest(path: string, params: Record<string, unknown>, responseType: 'json' | 'text' = 'json') {
  const response = await fetch(`${BASE_URL}${appendParams(path, params)}`)
  const text = await response.text()
  if (!response.ok) throw new Error(`Wolfram API error (${response.status}): ${text}`)
  if (responseType === 'text') return { result: text }
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { body: text }
  }
}

async function runQuery(auth: unknown, input: string, mode: QueryMode, extraParams?: Record<string, unknown>) {
  const id = appId(auth)
  if (mode === 'short') return wolframRequest('/v1/result', { appid: id, i: input, ...extraParams }, 'text')
  if (mode === 'spoken') return wolframRequest('/v1/spoken', { appid: id, i: input, ...extraParams }, 'text')
  return wolframRequest('/v2/query', {
    appid: id,
    input,
    output: 'json',
    format: 'plaintext,image',
    ...extraParams,
  })
}

const fullResultsQueryAction = createAction({
  name: 'full_results_query',
  displayName: 'Full Results Query',
  description: 'Run a Wolfram Alpha Full Results API query and return JSON pods',
  requireAuth: true,
  props: {
    input: Property.LongText({ displayName: 'Input', description: 'Free-form Wolfram Alpha query', required: true }),
    format: Property.ShortText({ displayName: 'Format', description: 'Pod formats such as plaintext,image,mathml', required: false, defaultValue: 'plaintext,image' }),
    includepodid: Property.ShortText({ displayName: 'Include Pod ID', required: false }),
    excludepodid: Property.ShortText({ displayName: 'Exclude Pod ID', required: false }),
    units: Property.StaticDropdown({
      displayName: 'Units',
      required: false,
      options: {
        options: [
          { label: 'Metric', value: 'metric' },
          { label: 'Imperial', value: 'imperial' },
        ],
      },
    }),
    location: Property.ShortText({ displayName: 'Location', description: 'Optional user location context', required: false }),
    assumption: Property.ShortText({ displayName: 'Assumption', description: 'Optional Wolfram Alpha assumption string', required: false }),
  },
  async run(context) {
    const { input, format, includepodid, excludepodid, units, location, assumption } = context.propsValue as unknown as {
      input: string
      format?: string
      includepodid?: string
      excludepodid?: string
      units?: string
      location?: string
      assumption?: string
    }
    return runQuery(context.auth, input, 'full', {
      output: 'json',
      format: format || 'plaintext,image',
      includepodid,
      excludepodid,
      units,
      location,
      assumption,
    })
  },
})

const shortAnswerAction = createAction({
  name: 'short_answer',
  displayName: 'Short Answer',
  description: 'Run a Wolfram Alpha Short Answers API query and return a concise text result',
  requireAuth: true,
  props: {
    input: Property.LongText({ displayName: 'Input', description: 'Free-form Wolfram Alpha query', required: true }),
    units: Property.StaticDropdown({
      displayName: 'Units',
      required: false,
      options: {
        options: [
          { label: 'Metric', value: 'metric' },
          { label: 'Imperial', value: 'imperial' },
        ],
      },
    }),
  },
  async run(context) {
    const { input, units } = context.propsValue as unknown as { input: string; units?: string }
    return runQuery(context.auth, input, 'short', { units })
  },
})

const spokenResultAction = createAction({
  name: 'spoken_result',
  displayName: 'Spoken Result',
  description: 'Run a Wolfram Alpha Spoken Results API query and return conversational text',
  requireAuth: true,
  props: {
    input: Property.LongText({ displayName: 'Input', description: 'Free-form Wolfram Alpha query', required: true }),
    units: Property.StaticDropdown({
      displayName: 'Units',
      required: false,
      options: {
        options: [
          { label: 'Metric', value: 'metric' },
          { label: 'Imperial', value: 'imperial' },
        ],
      },
    }),
  },
  async run(context) {
    const { input, units } = context.propsValue as unknown as { input: string; units?: string }
    return runQuery(context.auth, input, 'spoken', { units })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom GET call to the Wolfram Alpha API',
  requireAuth: true,
  props: {
    path: Property.ShortText({ displayName: 'Path', description: 'API path such as /v2/query, /v1/result, or /v1/spoken', required: true }),
    queryParams: Property.Object({ displayName: 'Query Parameters', description: 'AppID is added automatically unless provided', required: false }),
    responseType: Property.StaticDropdown({
      displayName: 'Response Type',
      required: true,
      defaultValue: 'json',
      options: {
        options: [
          { label: 'JSON', value: 'json' },
          { label: 'Text', value: 'text' },
        ],
      },
    }),
  },
  async run(context) {
    const { path, queryParams, responseType } = context.propsValue as unknown as {
      path: string
      queryParams?: Record<string, unknown>
      responseType: 'json' | 'text'
    }
    return wolframRequest(path, { appid: appId(context.auth), ...(queryParams ?? {}) }, responseType)
  },
})

const queryResultChangedTrigger = createTrigger({
  name: 'query_result_changed',
  displayName: 'Query Result Changed',
  description: 'Polls a Wolfram Alpha query and triggers when the result changes',
  type: TriggerStrategy.POLLING,
  requireAuth: true,
  props: {
    input: Property.LongText({ displayName: 'Input', description: 'Free-form Wolfram Alpha query to monitor', required: true }),
    mode: Property.StaticDropdown({
      displayName: 'Query Mode',
      required: true,
      defaultValue: 'short',
      options: {
        options: [
          { label: 'Short Answer', value: 'short' },
          { label: 'Spoken Result', value: 'spoken' },
          { label: 'Full Results', value: 'full' },
        ],
      },
    }),
    units: Property.StaticDropdown({
      displayName: 'Units',
      required: false,
      options: {
        options: [
          { label: 'Metric', value: 'metric' },
          { label: 'Imperial', value: 'imperial' },
        ],
      },
    }),
  },
  sampleData: {
    input: 'population of France',
    mode: 'short',
    result: 'about 68 million people',
    previousResult: 'about 67.9 million people',
    _dedupe_key: 'population of France:abc123',
  },
  async onEnable(context) {
    await context.store.delete('lastResultHash')
    await context.store.delete('lastResult')
  },
  async onDisable(context) {
    await context.store.delete('lastResultHash')
    await context.store.delete('lastResult')
  },
  async run(context) {
    const { input, mode, units } = context.propsValue as unknown as { input: string; mode: QueryMode; units?: string }
    const result = await runQuery(context.auth, input, mode, { units })
    const serialized = JSON.stringify(result)
    const hash = stableHash(serialized)
    const previousHash = await context.store.get('lastResultHash') as string | null
    const previousResult = await context.store.get('lastResult')
    await context.store.put('lastResultHash', hash)
    await context.store.put('lastResult', result)
    if (!previousHash || previousHash === hash) return []
    return [{
      input,
      mode,
      result,
      previousResult,
      _dedupe_key: `${input}:${hash}`,
    }]
  },
})

export const wolfram = createPiece({
  displayName: 'Wolfram Alpha',
  description: 'Computational knowledge engine for math, science, units, and factual queries',
  logoUrl: 'https://cdn.activepieces.com/pieces/wolfram-alpha.png',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'AppID',
    description: 'Your Wolfram Alpha AppID',
    required: true,
  }),
  actions: [fullResultsQueryAction, shortAnswerAction, spokenResultAction, customApiCallAction],
  triggers: [queryResultChangedTrigger],
})
