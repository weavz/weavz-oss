import { createAction, createPiece, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const FIRECRAWL_API_BASE_URL = 'https://api.firecrawl.dev/v2'
const FIRECRAWL_API_ORIGIN = 'https://api.firecrawl.dev'
const POLLING_INTERVAL_MS = 5000

type JsonObject = Record<string, unknown>

function getApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth
  if (auth && typeof auth === 'object') {
    const value = auth as { secret_text?: unknown; apiKey?: unknown }
    if (typeof value.secret_text === 'string' && value.secret_text.trim()) return value.secret_text
    if (typeof value.apiKey === 'string' && value.apiKey.trim()) return value.apiKey
  }
  throw new Error('Firecrawl API key is required')
}

function asObject(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value as JsonObject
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

function removeEmpty(value: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null || entry === '') continue
    if (Array.isArray(entry) && entry.length === 0) continue
    result[key] = entry
  }
  return result
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function buildUrl(pathOrUrl: string, queryParams?: Record<string, unknown>): string {
  const url = pathOrUrl.startsWith('http://') || pathOrUrl.startsWith('https://')
    ? new URL(pathOrUrl)
    : new URL(`${FIRECRAWL_API_BASE_URL}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`)
  if (url.origin !== FIRECRAWL_API_ORIGIN) {
    throw new Error('Firecrawl API calls must target https://api.firecrawl.dev')
  }
  for (const [key, value] of Object.entries(queryParams ?? {})) {
    if (value === undefined || value === null) continue
    if (Array.isArray(value)) {
      for (const item of value) if (item !== undefined && item !== null) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
    }
  }
  return url.toString()
}

async function parseResponse(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  if ((response.headers.get('content-type') ?? '').includes('application/json')) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function firecrawlRequest(apiKey: string, path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(buildUrl(path), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...(init.headers as Record<string, string> | undefined),
    },
  })
  const body = await parseResponse(response)
  if (!response.ok) {
    throw new Error(`Firecrawl API error (${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`)
  }
  return body
}

function simpleFieldsSchema(fieldsValue: unknown): JsonObject {
  if (!Array.isArray(fieldsValue)) throw new Error('schema.fields must be an array')
  const properties: JsonObject = {}
  const required: string[] = []
  for (const field of fieldsValue) {
    const item = asObject(field, 'schema.fields item')
    const name = String(item.name ?? '')
    if (!/^[a-zA-Z0-9_.-]+$/.test(name)) {
      throw new Error(`Invalid field name: ${name}. Field names can only contain letters, numbers, underscores, dots and hyphens.`)
    }
    const type = ['string', 'number', 'boolean'].includes(String(item.type)) ? String(item.type) : 'string'
    properties[name] = removeEmpty({
      type,
      description: item.description,
    })
    if (item.isRequired) required.push(name)
  }
  return { type: 'object', properties, required }
}

function validateJsonSchemaShape(schema: unknown): JsonObject {
  const value = asObject(schema, 'JSON schema')
  if (typeof value.type !== 'string' && value.properties === undefined && value.items === undefined && value.oneOf === undefined && value.anyOf === undefined) {
    throw new Error('Advanced JSON schema must include a type, properties, items, oneOf, or anyOf')
  }
  return value
}

function jsonFormat(config: { prompt?: unknown; mode?: unknown; schema?: unknown }): JsonObject {
  const schemaContainer = asObject(config.schema, 'schema')
  const fields = schemaContainer.fields
  const schema = config.mode === 'advanced'
    ? validateJsonSchemaShape(fields)
    : simpleFieldsSchema(fields)
  return removeEmpty({
    type: 'json',
    prompt: config.prompt,
    schema,
  })
}

function outputFormat(format: unknown, config?: { prompt?: unknown; mode?: unknown; schema?: unknown }): unknown {
  if (format === 'screenshot') return { type: 'screenshot', fullPage: true }
  if (format === 'json') return jsonFormat(config ?? {})
  return format || 'markdown'
}

function webhookConfig(useWebhook: unknown, webhookProperties: unknown): JsonObject | null {
  if (!useWebhook || !webhookProperties) return null
  const props = asObject(webhookProperties, 'webhookProperties')
  if (!props.webhookUrl) return null
  return removeEmpty({
    url: props.webhookUrl,
    headers: props.webhookHeaders,
    metadata: props.webhookMetadata,
    events: Array.isArray(props.webhookEvents) && props.webhookEvents.length > 0 ? props.webhookEvents : undefined,
  })
}

async function pollJob(apiKey: string, jobId: unknown, actionType: 'extract' | 'crawl', timeoutSeconds: number): Promise<unknown> {
  if (typeof jobId !== 'string' || !jobId) throw new Error(`Firecrawl ${actionType} response did not include a job id`)
  const maxAttempts = Math.max(1, Math.ceil(timeoutSeconds / 5))
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, POLLING_INTERVAL_MS))
    const status = await firecrawlRequest(apiKey, `/${actionType}/${encodeURIComponent(jobId)}`) as JsonObject
    if (status.status === 'completed') return status
    if (status.status === 'failed') throw new Error(`${actionType} job failed: ${JSON.stringify(status)}`)
  }
  throw new Error(`${actionType} job timed out after ${timeoutSeconds} second(s)`)
}

const firecrawlAuth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: `Follow these steps to obtain your Firecrawl API Key:

1. Visit Firecrawl and create an account.
2. Log in and navigate to your dashboard.
3. Locate and copy your API key from the API settings section.`,
  required: true,
  validate: async ({ auth }) => {
    try {
      await firecrawlRequest(getApiKey(auth), '/team/credit-usage', { method: 'GET' })
      return { valid: true }
    } catch {
      return { valid: false, error: 'Invalid API Key' }
    }
  },
})

const dataFieldsProperty = () => Property.Array({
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
})

const schemaModeProperty = () => Property.StaticDropdown({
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
})

const advancedSchemaProperty = () => Property.Json({
  displayName: 'JSON Schema',
  description: 'JSON Schema definition to pass to Firecrawl.',
  required: true,
  defaultValue: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      age: { type: 'number' },
    },
    required: ['name'],
  },
})

const formatOptions = [
  { label: 'Markdown', value: 'markdown' },
  { label: 'Summary', value: 'summary' },
  { label: 'Links', value: 'links' },
  { label: 'HTML', value: 'html' },
  { label: 'Screenshot', value: 'screenshot' },
  { label: 'JSON', value: 'json' },
]

const scrape = createAction({
  auth: firecrawlAuth,
  name: 'scrape',
  displayName: 'Scrape Website',
  description: 'Scrape a website by performing a series of actions like clicking, typing, taking screenshots, and extracting data.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Website URL', description: 'The webpage URL to scrape.', required: true }),
    timeout: Property.Number({ displayName: 'Timeout (ms)', description: 'Maximum time to wait for the page to load (in milliseconds).', required: false, defaultValue: 60000 }),
    useActions: Property.Checkbox({ displayName: 'Perform Actions Before Scraping', description: 'Enable to perform a sequence of actions on the page before scraping.', required: false, defaultValue: false }),
    actionProperties: Property.DynamicProperties({
      displayName: 'Action Properties',
      description: 'Properties for actions that will be performed on the page.',
      required: false,
      refreshers: ['useActions'],
      auth: firecrawlAuth,
      props: async (propsValue) => {
        if (!propsValue.useActions) return {} as any
        return {
          actions: Property.Json({
            displayName: 'Actions',
            description: 'Sequence of actions to perform on the page.',
            required: false,
            defaultValue: [{ type: 'wait', selector: '#example' }, { type: 'click', selector: '#button' }],
          }),
        }
      },
    }),
    formats: Property.Dropdown({
      auth: firecrawlAuth,
      displayName: 'Output Format',
      description: 'Choose what format you want your output in.',
      required: true,
      refreshers: [],
      options: async () => ({ options: [...formatOptions, { label: 'Raw HTML', value: 'rawHtml' }, { label: 'Images', value: 'images' }] }),
      defaultValue: 'markdown',
    }),
    extractPrompt: Property.DynamicProperties({
      displayName: 'Extraction Prompt',
      description: 'Prompt for extracting data.',
      required: false,
      refreshers: ['formats'],
      auth: firecrawlAuth,
      props: async (propsValue) => {
        if (propsValue.formats !== 'json') return {} as any
        return {
          prompt: Property.LongText({
            displayName: 'Extraction Prompt',
            description: 'Describe what information you want to extract.',
            required: false,
            defaultValue: 'Extract the following data from the provided text.',
          }),
        }
      },
    }),
    extractMode: Property.DynamicProperties({
      displayName: 'Schema Mode',
      description: 'Data schema type.',
      required: false,
      refreshers: ['formats'],
      auth: firecrawlAuth,
      props: async (propsValue) => propsValue.formats === 'json' ? { mode: schemaModeProperty() } : {} as any,
    }),
    extractSchema: Property.DynamicProperties({
      displayName: 'Data Definition',
      required: false,
      refreshers: ['formats', 'extractMode'],
      auth: firecrawlAuth,
      props: async (propsValue) => {
        if (propsValue.formats !== 'json') return {} as any
        const extractMode = propsValue.extractMode as JsonObject | undefined
        return extractMode?.mode === 'advanced'
          ? { fields: advancedSchemaProperty() }
          : { fields: dataFieldsProperty() }
      },
    }),
  },
  async run({ auth, propsValue }) {
    const selectedFormat = propsValue.formats || 'markdown'
    const formats = [outputFormat(selectedFormat, {
      prompt: (propsValue.extractPrompt as JsonObject | undefined)?.prompt,
      mode: (propsValue.extractMode as JsonObject | undefined)?.mode,
      schema: propsValue.extractSchema,
    })]
    if (selectedFormat !== 'screenshot') formats.push({ type: 'screenshot', fullPage: true })
    const body = removeEmpty({
      url: propsValue.url,
      timeout: propsValue.timeout,
      actions: propsValue.useActions ? (propsValue.actionProperties as JsonObject | undefined)?.actions ?? [] : undefined,
      formats,
    })
    const result = await firecrawlRequest(getApiKey(auth), '/scrape', { method: 'POST', body: JSON.stringify(body) }) as JsonObject
    const data = result.data && typeof result.data === 'object' ? result.data as JsonObject : null
    if (!data) return result
    return {
      ...result,
      data: {
        screenshot: data.screenshot,
        [String(selectedFormat)]: data[String(selectedFormat)],
        metadata: data.metadata,
      },
    }
  },
})

const extract = createAction({
  auth: firecrawlAuth,
  name: 'extract',
  displayName: 'Extract Structured Data',
  description: 'Extract structured data from multiple URLs using AI.',
  requireAuth: true,
  props: {
    urls: Property.Array({
      displayName: 'URLs',
      description: 'Add one or more URLs to extract data from.',
      required: true,
      properties: {
        url: Property.ShortText({ displayName: 'URL', description: 'Website URL to extract data from', required: true }),
      },
    }),
    prompt: Property.LongText({ displayName: 'Extraction Prompt', description: 'Describe what information you want to extract.', required: false, defaultValue: 'Extract the following data from the provided content.' }),
    enableWebSearch: Property.Checkbox({ displayName: 'Enable Web Search', description: 'Enable web search to find additional context.', required: false, defaultValue: false }),
    timeout: Property.Number({ displayName: 'Timeout (seconds)', description: 'Timeout in seconds after which the task will be cancelled', required: false, defaultValue: 300 }),
    mode: schemaModeProperty(),
    schema: Property.DynamicProperties({
      displayName: 'Data Definition',
      auth: firecrawlAuth,
      required: true,
      refreshers: ['mode'],
      props: async (propsValue) => propsValue.mode === 'advanced' ? { fields: advancedSchemaProperty() } : { fields: dataFieldsProperty() },
    }),
  },
  async run({ auth, propsValue }) {
    const apiKey = getApiKey(auth)
    const urls = Array.isArray(propsValue.urls)
      ? propsValue.urls.map((item) => (item as { url?: string }).url).filter(Boolean)
      : []
    const body = removeEmpty({
      urls,
      ...jsonFormat({ prompt: propsValue.prompt, mode: propsValue.mode, schema: propsValue.schema }),
      enableWebSearch: propsValue.enableWebSearch ? true : undefined,
    })
    const response = await firecrawlRequest(apiKey, '/extract', { method: 'POST', body: JSON.stringify(body) }) as JsonObject
    return pollJob(apiKey, response.id, 'extract', Number(propsValue.timeout || 300))
  },
})

const crawl = createAction({
  auth: firecrawlAuth,
  name: 'crawl',
  displayName: 'Crawl',
  description: 'Crawl multiple pages from a website based on specified rules and patterns.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', description: 'The base URL to start crawling from.', required: true }),
    prompt: Property.LongText({ displayName: 'Prompt', description: 'Describe what information you want to extract.', required: false, defaultValue: 'Get me all of the blog pages on the website, probably localed in /blog' }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of pages to crawl. Default limit is 10.', required: false, defaultValue: 10 }),
    formats: Property.Dropdown({
      auth: firecrawlAuth,
      displayName: 'Output Format',
      description: 'Choose what format you want your output in.',
      required: true,
      refreshers: [],
      options: async () => ({ options: formatOptions }),
      defaultValue: 'markdown',
    }),
    onlyMainContent: Property.Checkbox({ displayName: 'Only Main Content', description: 'Only return the main content of the page, excluding headers, navs, footers, etc.', required: false, defaultValue: false }),
    extractMode: Property.DynamicProperties({
      auth: firecrawlAuth,
      displayName: 'Schema Mode',
      description: 'Data schema type.',
      required: false,
      refreshers: ['formats'],
      props: async (propsValue) => propsValue.formats === 'json' ? { mode: schemaModeProperty() } : {} as any,
    }),
    extractSchema: Property.DynamicProperties({
      auth: firecrawlAuth,
      displayName: 'Data Definition',
      required: false,
      refreshers: ['formats', 'extractMode'],
      props: async (propsValue) => {
        if (propsValue.formats !== 'json') return {} as any
        const extractMode = propsValue.extractMode as JsonObject | undefined
        return extractMode?.mode === 'advanced'
          ? { fields: advancedSchemaProperty() }
          : { fields: dataFieldsProperty() }
      },
    }),
    timeout: Property.Number({ displayName: 'Timeout (seconds)', description: 'Timeout in seconds after which the task will be cancelled', required: false, defaultValue: 300 }),
    useWebhook: Property.Checkbox({ displayName: 'Deliver Results to Webhook', description: 'Enable to send crawl results to a webhook URL.', required: false, defaultValue: false }),
    webhookProperties: Property.DynamicProperties({
      displayName: 'Webhook Properties',
      description: 'Properties for webhook configuration.',
      required: false,
      refreshers: ['useWebhook'],
      auth: firecrawlAuth,
      props: async (propsValue) => {
        if (!propsValue.useWebhook) return {} as any
        return {
          webhookUrl: Property.ShortText({ displayName: 'Webhook URL', description: 'The URL to send the webhook to.', required: true }),
          webhookHeaders: Property.Json({ displayName: 'Webhook Headers', description: 'Headers to send to the webhook URL.', required: false, defaultValue: {} }),
          webhookMetadata: Property.Json({ displayName: 'Webhook Metadata', description: 'Custom metadata for this crawl.', required: false, defaultValue: {} }),
          webhookEvents: Property.Array({ displayName: 'Webhook Events', description: 'Type of events that should be sent to the webhook URL.', required: false, defaultValue: ['completed', 'page', 'failed', 'started'] }),
        }
      },
    }),
  },
  async run({ auth, propsValue }) {
    const apiKey = getApiKey(auth)
    const selectedFormat = propsValue.formats || 'markdown'
    const scrapeOptions = removeEmpty({
      formats: [outputFormat(selectedFormat, {
        mode: (propsValue.extractMode as JsonObject | undefined)?.mode,
        schema: propsValue.extractSchema,
      })],
      onlyMainContent: propsValue.onlyMainContent,
      maxAge: 172800000,
    })
    const body = removeEmpty({
      url: propsValue.url,
      sitemap: 'include',
      crawlEntireDomain: false,
      maxDiscoveryDepth: 10,
      limit: propsValue.limit,
      prompt: propsValue.prompt,
      scrapeOptions,
      webhook: webhookConfig(propsValue.useWebhook, propsValue.webhookProperties),
    })
    const response = await firecrawlRequest(apiKey, '/crawl', { method: 'POST', body: JSON.stringify(body) }) as JsonObject
    return pollJob(apiKey, response.id, 'crawl', Number(propsValue.timeout || 300))
  },
})

const crawlResults = createAction({
  auth: firecrawlAuth,
  name: 'crawlResults',
  displayName: 'Crawl Results',
  description: 'Get the results of a crawl job.',
  requireAuth: true,
  props: {
    crawlId: Property.ShortText({ displayName: 'Crawl ID', description: 'The ID of the crawl job to check.', required: true }),
  },
  async run({ auth, propsValue }) {
    return firecrawlRequest(getApiKey(auth), `/crawl/${encodeURIComponent(String(propsValue.crawlId))}`)
  },
})

const map = createAction({
  auth: firecrawlAuth,
  name: 'map',
  displayName: 'Map Websites',
  description: 'Input a website and get all the urls on the website.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Main Website URL', description: 'The webpage URL to start scraping from.', required: true }),
    subdomain: Property.Checkbox({ displayName: 'Include subdomain', description: 'Include and crawl pages from subdomains of the target website.', required: false, defaultValue: false }),
    limit: Property.Number({ displayName: 'Limit', description: 'Maximum number of links to return (max: 100,000)', required: false, defaultValue: 5000 }),
  },
  async run({ auth, propsValue }) {
    return firecrawlRequest(getApiKey(auth), '/map', {
      method: 'POST',
      body: JSON.stringify(removeEmpty({
        url: propsValue.url,
        sitemap: 'include',
        includeSubdomains: propsValue.subdomain,
        limit: propsValue.limit,
      })),
    })
  },
})

const customApiCall = createAction({
  auth: firecrawlAuth,
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to a specific endpoint',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL or Path', description: 'Firecrawl API path such as /scrape, or a full URL.', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'PUT', value: 'PUT' },
        { label: 'DELETE', value: 'DELETE' },
        { label: 'HEAD', value: 'HEAD' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', description: 'Authorization headers are injected automatically from your connection.', required: false }),
    queryParams: Property.Object({ displayName: 'Query Parameters', required: false }),
    body_type: Property.StaticDropdown({
      displayName: 'Body Type',
      required: false,
      defaultValue: 'none',
      options: { disabled: false, options: [
        { label: 'None', value: 'none' },
        { label: 'JSON', value: 'json' },
        { label: 'Form Data', value: 'form_data' },
        { label: 'Raw', value: 'raw' },
      ] },
    }),
    body: Property.Json({ displayName: 'Body', required: false }),
    response_is_binary: Property.Checkbox({ displayName: 'Response is Binary ?', description: 'Enable for files like PDFs, images, etc.', required: false, defaultValue: false }),
    failsafe: Property.Checkbox({ displayName: 'No Error on Failure', required: false }),
    timeout: Property.Number({ displayName: 'Timeout (in seconds)', required: false }),
    followRedirects: Property.Checkbox({ displayName: 'Follow redirects', required: false, defaultValue: false }),
  },
  async run({ auth, propsValue }) {
    const headers = { ...((propsValue.headers as Record<string, string> | undefined) ?? {}) }
    const bodyType = String(propsValue.body_type ?? 'none')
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

    const controller = propsValue.timeout ? new AbortController() : undefined
    const timer = propsValue.timeout ? setTimeout(() => controller?.abort(), Number(propsValue.timeout) * 1000) : undefined
    try {
      const response = await fetch(buildUrl(String(propsValue.url), propsValue.queryParams as Record<string, unknown> | undefined), {
        method: String(propsValue.method ?? 'GET'),
        headers: {
          ...headers,
          Authorization: `Bearer ${getApiKey(auth)}`,
        },
        body: ['GET', 'HEAD'].includes(String(propsValue.method ?? 'GET')) ? undefined : body,
        signal: controller?.signal,
        redirect: propsValue.followRedirects ? 'follow' : 'manual',
      })
      const resultHeaders = Object.fromEntries(response.headers.entries())
      const resultBody = propsValue.response_is_binary
        ? bytesToBase64(new Uint8Array(await response.arrayBuffer()))
        : await parseResponse(response)
      const result = { status: response.status, headers: resultHeaders, body: resultBody }
      if (!response.ok && !propsValue.failsafe) {
        throw new Error(`Firecrawl API error (${response.status}): ${typeof resultBody === 'string' ? resultBody : JSON.stringify(resultBody)}`)
      }
      return result
    } finally {
      if (timer) clearTimeout(timer)
    }
  },
})

export const firecrawl = createPiece({
  displayName: 'Firecrawl',
  description: 'Extract structured data from websites using AI with natural language prompts',
  minimumSupportedRelease: '0.30.0',
  logoUrl: 'https://cdn.activepieces.com/pieces/firecrawl.png',
  categories: [PieceCategory.ARTIFICIAL_INTELLIGENCE],
  authors: ['geekyme-fsmk', 'geekyme', 'arinmakk'],
  auth: firecrawlAuth,
  actions: [scrape, extract, crawl, crawlResults, map, customApiCall],
  triggers: [],
})
