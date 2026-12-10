import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const CONTEXT_DEV_BASE_URL = 'https://api.context.dev/v1'

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function getApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (isRecord(auth)) {
    const props = isRecord(auth.props) ? auth.props : auth
    const value = props.apiKey ?? props.secret_text
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  throw new Error('Context.dev API key is required.')
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (value === undefined || value === null || value === '') return {}
  const parsed = typeof value === 'string' ? JSON.parse(value) : value
  if (!isRecord(parsed)) throw new Error(`${label} must be a JSON object.`)
  return parsed
}

function parseStringList(value: unknown, label: string): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) {
    const items = value.map(item => String(item).trim()).filter(Boolean)
    return items.length ? items : undefined
  }
  if (typeof value === 'string') {
    const items = value.split(',').map(item => item.trim()).filter(Boolean)
    return items.length ? items : undefined
  }
  throw new Error(`${label} must be a comma-separated string or array.`)
}

function clampInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value ?? fallback)
  if (!Number.isFinite(numeric)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(numeric)))
}

function appendQuery(url: URL, query?: JsonObject): void {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
      continue
    }
    if (typeof value === 'object') {
      url.searchParams.set(key, JSON.stringify(value))
      continue
    }
    url.searchParams.set(key, String(value))
  }
}

function contextDevUrl(path: string, query?: JsonObject): URL {
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (/%(?:2e|2f|5c)/i.test(normalized)) {
    throw new Error('Context.dev API path must not contain encoded dot, slash, or backslash characters.')
  }
  const url = new URL(`${CONTEXT_DEV_BASE_URL}${normalized}`)
  if (url.origin !== 'https://api.context.dev' || !url.pathname.startsWith('/v1/')) {
    throw new Error('Context.dev API path escaped the /v1 boundary.')
  }
  appendQuery(url, query)
  return url
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return { status: response.status }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function contextDevRequest(auth: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = (options.method ?? 'GET').toUpperCase()
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(contextDevUrl(path, options.query).toString(), {
    method,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${getApiKey(auth)}`,
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const payload = await readResponse(response)
  if (!response.ok) {
    throw new Error(`Context.dev API error (${response.status}): ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`)
  }
  return payload
}

function urlProp() {
  return Property.ShortText({
    displayName: 'URL',
    description: 'Full URL including http:// or https://.',
    required: true,
  })
}

const scrapeMarkdownAction = createAction({
  name: 'scrape_markdown',
  displayName: 'Scrape Markdown',
  description: 'Scrape a URL into clean GitHub Flavored Markdown for LLM and RAG workflows.',
  requireAuth: true,
  props: {
    url: urlProp(),
    includeLinks: Property.Checkbox({ displayName: 'Include Links', required: false, defaultValue: true }),
    includeImages: Property.Checkbox({ displayName: 'Include Images', required: false, defaultValue: false }),
    useMainContentOnly: Property.Checkbox({ displayName: 'Main Content Only', required: false, defaultValue: false }),
    includeSelectors: Property.LongText({
      displayName: 'Include Selectors',
      description: 'Comma-separated CSS selectors to keep.',
      required: false,
    }),
    excludeSelectors: Property.LongText({
      displayName: 'Exclude Selectors',
      description: 'Comma-separated CSS selectors to remove.',
      required: false,
    }),
    maxAgeMs: Property.Number({ displayName: 'Max Cache Age Ms', description: '0 to force a fresh scrape; max 30 days.', required: false, defaultValue: 86400000 }),
    waitForMs: Property.Number({ displayName: 'Wait For Ms', description: '0-30000 ms extra wait after page load.', required: false }),
    timeoutMs: Property.Number({ displayName: 'Timeout Ms', description: '1000-300000 ms request timeout.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      url: string
      includeLinks?: boolean
      includeImages?: boolean
      useMainContentOnly?: boolean
      includeSelectors?: string
      excludeSelectors?: string
      maxAgeMs?: number
      waitForMs?: number
      timeoutMs?: number
    }
    return contextDevRequest(context.auth, '/web/scrape/markdown', {
      query: {
        url: props.url,
        includeLinks: props.includeLinks !== false,
        includeImages: props.includeImages === true,
        shortenBase64Images: true,
        useMainContentOnly: props.useMainContentOnly === true,
        includeSelectors: parseStringList(props.includeSelectors, 'Include Selectors'),
        excludeSelectors: parseStringList(props.excludeSelectors, 'Exclude Selectors'),
        maxAgeMs: clampInteger(props.maxAgeMs, 86400000, 0, 2592000000),
        ...(hasValue(props.waitForMs) ? { waitForMs: clampInteger(props.waitForMs, 0, 0, 30000) } : {}),
        ...(hasValue(props.timeoutMs) ? { timeoutMS: clampInteger(props.timeoutMs, 300000, 1000, 300000) } : {}),
      },
    })
  },
})

const extractStructuredDataAction = createAction({
  name: 'extract_structured_data',
  displayName: 'Extract Structured Data',
  description: 'Extract schema-shaped data from a website using Context.dev Web Extract.',
  requireAuth: true,
  props: {
    url: urlProp(),
    schema: Property.Json({
      displayName: 'JSON Schema',
      description: 'JSON Schema describing the response data shape.',
      required: true,
    }),
    instructions: Property.LongText({
      displayName: 'Instructions',
      description: 'Optional extraction guidance, max 2000 characters.',
      required: false,
    }),
    factCheck: Property.Checkbox({
      displayName: 'Fact Check',
      description: 'Only return values stated on crawled pages.',
      required: false,
      defaultValue: false,
    }),
    followSubdomains: Property.Checkbox({ displayName: 'Follow Subdomains', required: false, defaultValue: false }),
    maxPages: Property.Number({ displayName: 'Max Pages', description: '1-50 pages.', required: false, defaultValue: 5 }),
    maxDepth: Property.Number({ displayName: 'Max Depth', required: false }),
    maxAgeMs: Property.Number({ displayName: 'Max Cache Age Ms', required: false, defaultValue: 604800000 }),
    stopAfterMs: Property.Number({ displayName: 'Stop After Ms', description: '10000-110000 ms soft crawl budget.', required: false, defaultValue: 80000 }),
  },
  async run(context) {
    const props = context.propsValue as {
      url: string
      schema: unknown
      instructions?: string
      factCheck?: boolean
      followSubdomains?: boolean
      maxPages?: number
      maxDepth?: number
      maxAgeMs?: number
      stopAfterMs?: number
    }
    return contextDevRequest(context.auth, '/web/extract', {
      method: 'POST',
      body: {
        url: props.url,
        schema: parseJsonObject(props.schema, 'JSON Schema'),
        ...(hasValue(props.instructions) ? { instructions: String(props.instructions).slice(0, 2000) } : {}),
        factCheck: props.factCheck === true,
        followSubdomains: props.followSubdomains === true,
        maxPages: clampInteger(props.maxPages, 5, 1, 50),
        ...(hasValue(props.maxDepth) ? { maxDepth: clampInteger(props.maxDepth, 1, 0, 50) } : {}),
        maxAgeMs: clampInteger(props.maxAgeMs, 604800000, 0, 2592000000),
        stopAfterMs: clampInteger(props.stopAfterMs, 80000, 10000, 110000),
      },
    })
  },
})

const retrieveBrandAction = createAction({
  name: 'retrieve_brand',
  displayName: 'Retrieve Brand',
  description: 'Retrieve brand, company, logo, social, and industry data from a domain, email, name, or ticker.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', required: false }),
    email: Property.ShortText({ displayName: 'Email', required: false }),
    name: Property.ShortText({ displayName: 'Name', required: false }),
    ticker: Property.ShortText({ displayName: 'Ticker', required: false }),
    maxSpeed: Property.Checkbox({ displayName: 'Max Speed', required: false, defaultValue: false }),
    maxAgeMs: Property.Number({ displayName: 'Max Cache Age Ms', required: false, defaultValue: 7776000000 }),
    timeoutMs: Property.Number({ displayName: 'Timeout Ms', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject & { maxSpeed?: boolean; maxAgeMs?: number; timeoutMs?: number }
    const identifiers = ['domain', 'email', 'name', 'ticker'].filter(key => hasValue(props[key]))
    if (identifiers.length !== 1) {
      throw new Error('Provide exactly one brand identifier: domain, email, name, or ticker.')
    }
    const common = {
      maxSpeed: props.maxSpeed === true,
      maxAgeMs: clampInteger(props.maxAgeMs, 7776000000, 86400000, 31536000000),
      ...(hasValue(props.timeoutMs) ? { timeoutMS: clampInteger(props.timeoutMs, 300000, 1000, 300000) } : {}),
    }
    if (hasValue(props.domain)) return contextDevRequest(context.auth, '/brand/retrieve', { query: { domain: props.domain, ...common } })
    if (hasValue(props.email)) return contextDevRequest(context.auth, '/brand/retrieve-by-email', { query: { email: props.email, ...common } })
    if (hasValue(props.name)) return contextDevRequest(context.auth, '/brand/retrieve-by-name', { query: { name: props.name, ...common } })
    return contextDevRequest(context.auth, '/brand/retrieve-by-ticker', { query: { ticker: props.ticker, ...common } })
  },
})

const screenshotAction = createAction({
  name: 'screenshot',
  displayName: 'Screenshot',
  description: 'Capture a viewport or full-page screenshot URL for a domain or direct URL.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', required: false }),
    directUrl: Property.ShortText({ displayName: 'Direct URL', required: false }),
    fullScreenshot: Property.Checkbox({ displayName: 'Full Page', required: false, defaultValue: false }),
    handleCookiePopup: Property.Checkbox({ displayName: 'Handle Cookie Popup', required: false, defaultValue: false }),
    page: Property.StaticDropdown({
      displayName: 'Page Type',
      required: false,
      options: {
        options: ['login', 'signup', 'blog', 'careers', 'pricing', 'terms', 'privacy', 'contact'].map(value => ({ label: value, value })),
      },
    }),
    viewportWidth: Property.Number({ displayName: 'Viewport Width', required: false, defaultValue: 1920 }),
    viewportHeight: Property.Number({ displayName: 'Viewport Height', required: false, defaultValue: 1080 }),
    maxAgeMs: Property.Number({ displayName: 'Max Cache Age Ms', required: false, defaultValue: 86400000 }),
    waitForMs: Property.Number({ displayName: 'Wait For Ms', required: false, defaultValue: 3000 }),
    timeoutMs: Property.Number({ displayName: 'Timeout Ms', required: false }),
  },
  async run(context) {
    const props = context.propsValue as {
      domain?: string
      directUrl?: string
      fullScreenshot?: boolean
      handleCookiePopup?: boolean
      page?: string
      viewportWidth?: number
      viewportHeight?: number
      maxAgeMs?: number
      waitForMs?: number
      timeoutMs?: number
    }
    if (hasValue(props.domain) === hasValue(props.directUrl)) {
      throw new Error('Provide exactly one of Domain or Direct URL.')
    }
    return contextDevRequest(context.auth, '/web/screenshot', {
      query: {
        domain: props.domain,
        directUrl: props.directUrl,
        fullScreenshot: props.fullScreenshot === true ? 'true' : 'false',
        handleCookiePopup: props.handleCookiePopup === true ? 'true' : 'false',
        page: props.directUrl ? undefined : props.page,
        viewport: {
          width: clampInteger(props.viewportWidth, 1920, 320, 7680),
          height: clampInteger(props.viewportHeight, 1080, 240, 4320),
        },
        maxAgeMs: clampInteger(props.maxAgeMs, 86400000, 0, 2592000000),
        waitForMs: clampInteger(props.waitForMs, 3000, 0, 30000),
        ...(hasValue(props.timeoutMs) ? { timeoutMS: clampInteger(props.timeoutMs, 300000, 1000, 300000) } : {}),
      },
    })
  },
})

export const contextDev = createPiece({
  displayName: 'Context.dev',
  description: 'Scrape live web content, extract structured website data, capture screenshots, and retrieve brand intelligence.',
  logoUrl: 'https://weavz.io/integrations/context-dev.svg',
  authors: [],
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE, PieceCategory.DEVELOPER_TOOLS],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Context.dev API key, sent as a bearer token.',
    required: true,
  }),
  actions: [scrapeMarkdownAction, extractStructuredDataAction, retrieveBrandAction, screenshotAction],
  triggers: [],
})
