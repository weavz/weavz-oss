import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const ZYTE_API_URL = 'https://api.zyte.com/v1/extract'

function getApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (auth && typeof auth === 'object') {
    const value = auth as { apiKey?: unknown; secret_text?: unknown }
    if (typeof value.apiKey === 'string' && value.apiKey.trim()) return value.apiKey.trim()
    if (typeof value.secret_text === 'string' && value.secret_text.trim()) return value.secret_text.trim()
  }
  throw new Error('Zyte API key is required.')
}

function assertUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('URL is required.')
  const url = new URL(value.trim())
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('URL must use http or https.')
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(url.hostname)) throw new Error('Zyte API requires a domain hostname, not an IP address.')
  return url.toString()
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '') continue
    result[key] = value
  }
  return result
}

async function zyteExtract(apiKey: string, body: JsonObject): Promise<unknown> {
  const response = await fetch(ZYTE_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${apiKey}:`)}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  let payload: unknown = text
  try { payload = text ? JSON.parse(text) : null } catch { payload = text }
  if (!response.ok) {
    throw new Error(`Zyte API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

const fetchPage = createAction({
  name: 'fetch_page',
  displayName: 'Fetch Page',
  description: 'Fetch one explicit URL through Zyte API as HTTP response body or browser-rendered HTML.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', description: 'Absolute http or https URL with a domain hostname.', required: true }),
    mode: Property.StaticDropdown({
      displayName: 'Fetch Mode',
      required: true,
      defaultValue: 'http',
      options: { options: [{ label: 'HTTP Body', value: 'http' }, { label: 'Browser HTML', value: 'browser' }] },
    }),
    includeResponseHeaders: Property.Checkbox({ displayName: 'Include Response Headers', required: false, defaultValue: false }),
    screenshot: Property.Checkbox({ displayName: 'Screenshot', description: 'Only valid with Browser HTML mode.', required: false, defaultValue: false }),
    ipType: Property.StaticDropdown({
      displayName: 'IP Type',
      description: 'Leave automatic unless a site requires a specific type.',
      required: false,
      options: { options: [{ label: 'Automatic', value: '' }, { label: 'Datacenter', value: 'datacenter' }, { label: 'Residential', value: 'residential' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const mode = props.mode === 'browser' ? 'browser' : 'http'
    const body = clean({
      url: assertUrl(props.url),
      httpResponseBody: mode === 'http',
      browserHtml: mode === 'browser',
      screenshot: mode === 'browser' && props.screenshot === true,
      httpResponseHeaders: props.includeResponseHeaders === true,
      ipType: props.ipType,
    })
    return zyteExtract(getApiKey(context.auth), body)
  },
})

const extractStructuredData = createAction({
  name: 'extract_structured_data',
  displayName: 'Extract Structured Data',
  description: 'Extract one supported structured data type from a single URL using Zyte automatic extraction.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    extractionType: Property.StaticDropdown({
      displayName: 'Extraction Type',
      required: true,
      defaultValue: 'article',
      options: {
        options: [
          { label: 'Article', value: 'article' },
          { label: 'Article List', value: 'articleList' },
          { label: 'Product', value: 'product' },
          { label: 'Product List', value: 'productList' },
          { label: 'Job Posting', value: 'jobPosting' },
          { label: 'SERP', value: 'serp' },
        ],
      },
    }),
    extractFrom: Property.StaticDropdown({
      displayName: 'Extract From',
      description: 'SERP extraction ignores this setting because Zyte SERP cannot be combined with body/browser fields.',
      required: false,
      defaultValue: 'httpResponseBody',
      options: { options: [{ label: 'HTTP Response Body', value: 'httpResponseBody' }, { label: 'Browser HTML', value: 'browserHtml' }, { label: 'Browser HTML Only', value: 'browserHtmlOnly' }] },
    }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const type = String(props.extractionType || 'article')
    const body: JsonObject = { url: assertUrl(props.url), [type]: true }
    if (type !== 'serp') {
      body[`${type}Options`] = { extractFrom: props.extractFrom || 'httpResponseBody' }
    }
    return zyteExtract(getApiKey(context.auth), body)
  },
})

export const zyte = createPiece({
  displayName: 'Zyte',
  description: 'Web scraping API for unblocking pages, browser rendering, screenshots, and automatic data extraction.',
  logoUrl: 'https://weavz.io/integrations/zyte.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Zyte API key. It is sent as the Basic Auth username with an empty password.',
    required: true,
  }),
  actions: [fetchPage, extractStructuredData],
  triggers: [],
})
