import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const SCRAPINGBEE_BASE_URL = 'https://app.scrapingbee.com'

function getApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (auth && typeof auth === 'object') {
    const value = auth as { apiKey?: unknown; secret_text?: unknown }
    if (typeof value.apiKey === 'string' && value.apiKey.trim()) return value.apiKey.trim()
    if (typeof value.secret_text === 'string' && value.secret_text.trim()) return value.secret_text.trim()
  }
  throw new Error('ScrapingBee API key is required.')
}

function assertUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('URL is required.')
  const url = new URL(value.trim())
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('URL must use http or https.')
  return url.toString()
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

function addParam(params: URLSearchParams, name: string, value: unknown) {
  if (value === undefined || value === null || value === '') return
  if (typeof value === 'boolean') params.set(name, value ? 'true' : 'false')
  else params.set(name, String(value))
}

async function scrapingBeeRequest(apiKey: string, path: string, query: JsonObject): Promise<unknown> {
  const url = new URL(path, SCRAPINGBEE_BASE_URL)
  for (const [key, value] of Object.entries(query)) addParam(url.searchParams, key, value)
  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      Accept: 'application/json, text/html;q=0.9, text/plain;q=0.8',
      Authorization: `Bearer ${apiKey}`,
    },
  })
  const contentType = response.headers.get('content-type') ?? ''
  const text = await response.text()
  let body: unknown = text
  if (contentType.includes('application/json')) {
    try { body = JSON.parse(text) } catch { body = text }
  }
  if (!response.ok) {
    throw new Error(`ScrapingBee API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  }
  return body
}

const scrapeUrl = createAction({
  name: 'scrape_url',
  displayName: 'Scrape URL',
  description: 'Fetch one explicit URL through ScrapingBee with optional JavaScript rendering and proxy controls.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', description: 'Absolute http or https URL to scrape.', required: true }),
    renderJs: Property.Checkbox({ displayName: 'Render JavaScript', required: false, defaultValue: false }),
    premiumProxy: Property.Checkbox({ displayName: 'Premium Proxy', description: 'Use only when the target needs premium proxy handling.', required: false, defaultValue: false }),
    countryCode: Property.ShortText({ displayName: 'Country Code', description: 'Optional two-letter country code for geotargeting.', required: false }),
    waitMs: Property.Number({ displayName: 'Wait Milliseconds', description: 'Optional wait before returning the page, capped at 10000 ms.', required: false, defaultValue: 0 }),
    blockResources: Property.Checkbox({ displayName: 'Block Resources', description: 'Block images and CSS where possible to reduce cost and latency.', required: false, defaultValue: true }),
    returnPageSource: Property.Checkbox({ displayName: 'Return Page Source', description: 'Return HTML page source instead of rendered DOM when supported.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return scrapingBeeRequest(getApiKey(context.auth), '/api/v1/', {
      url: assertUrl(props.url),
      render_js: props.renderJs === true,
      premium_proxy: props.premiumProxy === true,
      country_code: props.countryCode,
      wait: clampNumber(props.waitMs, 0, 0, 10000),
      block_resources: props.blockResources !== false,
      return_page_source: props.returnPageSource === true,
    })
  },
})

const googleSearch = createAction({
  name: 'google_search',
  displayName: 'Google Search',
  description: 'Run one Google search through ScrapingBee and return structured SERP data.',
  requireAuth: true,
  props: {
    query: Property.ShortText({ displayName: 'Query', description: 'Search query to run.', required: true }),
    countryCode: Property.ShortText({ displayName: 'Country Code', description: 'Optional two-letter country code.', required: false, defaultValue: 'us' }),
    language: Property.ShortText({ displayName: 'Language', description: 'Optional Google interface language code.', required: false, defaultValue: 'en' }),
    resultLimit: Property.Number({ displayName: 'Result Limit', description: 'Maximum organic results requested, capped at 100.', required: false, defaultValue: 10 }),
    includeHtml: Property.Checkbox({ displayName: 'Include HTML', description: 'Include the full Google HTML response when supported.', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const query = String(props.query ?? '').trim()
    if (!query) throw new Error('Query is required.')
    return scrapingBeeRequest(getApiKey(context.auth), '/api/v1/store/google', {
      search: query,
      country_code: props.countryCode || 'us',
      language: props.language || 'en',
      nb_results: clampNumber(props.resultLimit, 10, 1, 100),
      add_html: props.includeHtml === true,
    })
  },
})

export const scrapingbee = createPiece({
  displayName: 'ScrapingBee',
  description: 'Web scraping and Google search API with JavaScript rendering, proxy handling, and structured SERP responses.',
  logoUrl: 'https://weavz.io/integrations/scrapingbee.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'ScrapingBee API key. Requests use the Authorization Bearer header.',
    required: true,
  }),
  actions: [scrapeUrl, googleSearch],
  triggers: [],
})
