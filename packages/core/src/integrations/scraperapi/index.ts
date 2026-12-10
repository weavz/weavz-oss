import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

// --- Actions ---

const scrapeUrlAction = createAction({
  name: 'scrape_url',
  displayName: 'Scrape URL',
  description: 'Scrape a web page through ScraperAPI with proxy rotation and optional JavaScript rendering',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', description: 'The URL to scrape', required: true }),
    render: Property.Checkbox({ displayName: 'Render JavaScript', description: 'Enable JavaScript rendering for dynamic pages', required: false, defaultValue: false }),
    country_code: Property.ShortText({ displayName: 'Country Code', description: 'Geo-target the request (e.g. us, gb, de)', required: false }),
    premium: Property.Checkbox({ displayName: 'Premium Proxy', description: 'Use premium residential proxies', required: false, defaultValue: false }),
  },
  async run(context) {
    const { url, render, country_code, premium } = context.propsValue as unknown as {
      url: string; render?: boolean; country_code?: string; premium?: boolean
    }
    const token = context.auth as unknown as string
    const params = new URLSearchParams({ api_key: token, url })
    if (render) params.set('render', 'true')
    if (country_code) params.set('country_code', country_code)
    if (premium) params.set('premium', 'true')
    const response = await fetch(`https://api.scraperapi.com/?${params}`)
    const text = await response.text()
    if (!response.ok) throw new Error(`ScraperAPI error (${response.status}): ${text}`)
    return { content: text, status: response.status, url }
  },
})

const structuredDataAction = createAction({
  name: 'structured_data',
  displayName: 'Structured Data',
  description: 'Extract structured data from a web page using auto-parsing',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', description: 'The URL to extract structured data from', required: true }),
  },
  async run(context) {
    const { url } = context.propsValue as unknown as { url: string }
    const token = context.auth as unknown as string
    const params = new URLSearchParams({ api_key: token, url, autoparse: 'true' })
    const response = await fetch(`https://api.scraperapi.com/?${params}`)
    const text = await response.text()
    if (!response.ok) throw new Error(`ScraperAPI error (${response.status}): ${text}`)
    try {
      return JSON.parse(text)
    } catch {
      return { content: text, status: response.status, url }
    }
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to ScraperAPI',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method', required: true,
      options: { options: [{ label: 'GET', value: 'GET' }, { label: 'POST', value: 'POST' }, { label: 'PUT', value: 'PUT' }, { label: 'PATCH', value: 'PATCH' }, { label: 'DELETE', value: 'DELETE' }] },
    }),
    path: Property.ShortText({ displayName: 'Path', description: 'API path (e.g. /?api_key=...&url=...)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const token = context.auth as unknown as string
    const separator = path.includes('?') ? '&' : '?'
    const url = `https://api.scraperapi.com${path}${separator}api_key=${encodeURIComponent(token)}`
    const response = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`ScraperAPI error (${response.status}): ${text}`)
    try {
      return JSON.parse(text)
    } catch {
      return { content: text, status: response.status }
    }
  },
})

export const scraperapi = createPiece({
  displayName: 'ScraperAPI',
  description: 'Web scraping API with proxy rotation and JavaScript rendering',
  logoUrl: 'https://weavz.io/integrations/scraperapi.svg',
  authors: [],
  categories: [PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your ScraperAPI key. Find it in your ScraperAPI dashboard.',
    required: true,
  }),
  actions: [scrapeUrlAction, structuredDataAction, customApiCallAction],
  triggers: [],
})
