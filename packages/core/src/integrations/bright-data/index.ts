import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BRIGHT_DATA_BASE_URL = 'https://api.brightdata.com'

function getApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (auth && typeof auth === 'object') {
    const value = auth as { apiKey?: unknown; secret_text?: unknown }
    if (typeof value.apiKey === 'string' && value.apiKey.trim()) return value.apiKey.trim()
    if (typeof value.secret_text === 'string' && value.secret_text.trim()) return value.secret_text.trim()
  }
  throw new Error('Bright Data API key is required.')
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue
    result[key] = value
  }
  return result
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function requireZone(value: unknown): string {
  const zone = String(value ?? '').trim()
  if (!zone) throw new Error('Bright Data zone is required.')
  return zone
}

function requireHttpUrl(value: unknown): string {
  const raw = String(value ?? '').trim()
  if (!raw) throw new Error('URL is required.')
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error('URL must be a valid absolute HTTP or HTTPS URL.')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('URL must use http or https.')
  }
  return parsed.toString()
}

async function brightDataRequest(apiKey: string, body: JsonObject): Promise<unknown> {
  const response = await fetch(`${BRIGHT_DATA_BASE_URL}/request`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json, text/plain;q=0.9, */*;q=0.8',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  let parsed: unknown = text
  try { parsed = text ? JSON.parse(text) : null } catch { parsed = text }
  if (!response.ok) {
    throw new Error(`Bright Data API error (${response.status}): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`)
  }
  return parsed
}

const responseFormatProp = Property.StaticDropdown({
  displayName: 'Response Format',
  required: false,
  defaultValue: 'json',
  options: {
    options: [
      { label: 'Structured JSON', value: 'json' },
      { label: 'Raw HTML/Text', value: 'raw' },
    ],
  },
})

const unlockUrlAction = createAction({
  name: 'unlock_url',
  displayName: 'Unlock URL',
  description: 'Fetch one explicit public URL through a Bright Data Web Unlocker zone. This action sends a single synchronous request.',
  requireAuth: true,
  props: {
    zone: Property.ShortText({ displayName: 'Web Unlocker Zone', description: 'Bright Data Web Unlocker API zone name.', required: true }),
    url: Property.LongText({ displayName: 'URL', description: 'Absolute http or https URL to fetch.', required: true }),
    responseFormat: responseFormatProp,
    dataFormat: Property.StaticDropdown({
      displayName: 'Data Format',
      description: 'Optional Bright Data transformation. Leave unset unless markdown or screenshot output is needed.',
      required: false,
      options: {
        options: [
          { label: 'None', value: '' },
          { label: 'Markdown', value: 'markdown' },
          { label: 'Screenshot', value: 'screenshot' },
        ],
      },
    }),
    country: Property.ShortText({ displayName: 'Country', description: 'Optional two-letter country code such as us, gb, or de.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return brightDataRequest(getApiKey(context.auth), clean({
      zone: requireZone(props.zone),
      url: requireHttpUrl(props.url),
      format: props.responseFormat || 'json',
      method: 'GET',
      country: props.country,
      data_format: props.dataFormat,
    }))
  },
})

const googleSearchAction = createAction({
  name: 'google_search',
  displayName: 'Google SERP Search',
  description: 'Run one Bright Data Google SERP request with a bounded query and structured JSON output by default.',
  requireAuth: true,
  props: {
    zone: Property.ShortText({ displayName: 'SERP API Zone', description: 'Bright Data SERP API zone name.', required: true }),
    query: Property.ShortText({ displayName: 'Query', required: true }),
    country: Property.ShortText({ displayName: 'Country', description: 'Two-letter country code for Google localization and proxy location.', required: false, defaultValue: 'us' }),
    language: Property.ShortText({ displayName: 'Language', description: 'Two-letter Google language code.', required: false, defaultValue: 'en' }),
    resultLimit: Property.Number({ displayName: 'Result Limit', description: 'Google num parameter, capped at 100.', required: false, defaultValue: 10 }),
    start: Property.Number({ displayName: 'Start Offset', description: 'Zero-based result offset.', required: false, defaultValue: 0 }),
    searchType: Property.StaticDropdown({
      displayName: 'Search Type',
      required: false,
      defaultValue: 'web',
      options: {
        options: [
          { label: 'Web', value: 'web' },
          { label: 'News', value: 'nws' },
          { label: 'Videos', value: 'vid' },
          { label: 'Local', value: 'lcl' },
        ],
      },
    }),
    responseFormat: responseFormatProp,
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const query = String(props.query ?? '').trim()
    if (!query) throw new Error('Query is required.')
    const searchUrl = new URL('https://www.google.com/search')
    searchUrl.searchParams.set('q', query)
    searchUrl.searchParams.set('gl', String(props.country || 'us').toLowerCase())
    searchUrl.searchParams.set('hl', String(props.language || 'en').toLowerCase())
    searchUrl.searchParams.set('num', String(clampInt(props.resultLimit, 10, 1, 100)))
    const start = clampInt(props.start, 0, 0, 1000)
    if (start > 0) searchUrl.searchParams.set('start', String(start))
    if (props.searchType && props.searchType !== 'web') searchUrl.searchParams.set('tbm', String(props.searchType))
    return brightDataRequest(getApiKey(context.auth), clean({
      zone: requireZone(props.zone),
      url: searchUrl.toString(),
      format: props.responseFormat || 'json',
      method: 'GET',
      country: props.country || 'us',
    }))
  },
})

export const brightData = createPiece({
  displayName: 'Bright Data',
  description: 'Web data acquisition with Bright Data Web Unlocker and SERP API zones.',
  logoUrl: 'https://weavz.io/integrations/bright-data.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS, PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Bright Data API key used as a Bearer token.',
    required: true,
  }),
  actions: [unlockUrlAction, googleSearchAction],
  triggers: [],
})
