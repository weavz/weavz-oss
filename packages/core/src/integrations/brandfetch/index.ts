import { createAction, createPiece, createTrigger, PieceAuth, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

type JsonObject = Record<string, unknown>

const BASE_URL = 'https://api.brandfetch.io'
const GRAPHQL_URL = 'https://graphql.brandfetch.io'
const LOGO_CDN_URL = 'https://cdn.brandfetch.io'
const CUSTOM_METHODS = ['GET', 'POST'] as const
const BRAND_WEBHOOK_EVENTS = ['brand.claimed', 'brand.deleted', 'brand.updated', 'brand.company.updated', 'brand.verified']

// Official Brandfetch docs checked 2026-06-21:
// https://docs.brandfetch.com/reference/brand-api
// https://docs.brandfetch.com/reference/brand-context-api
// https://docs.brandfetch.com/reference/brand-search-api
// API version anchor: /v2.

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function getAuth(auth: unknown): { token?: string; clientId?: string; webhookSigningSecret?: string } {
  if (typeof auth === 'string' && auth.trim()) return { token: auth.trim() }
  if (isObject(auth)) {
    const source = isObject(auth.props) ? auth.props : auth
    const token = typeof source.token === 'string' ? source.token.trim() : typeof source.apiKey === 'string' ? source.apiKey.trim() : ''
    const clientId = typeof source.clientId === 'string' ? source.clientId.trim() : undefined
    const webhookSigningSecret = typeof source.webhookSigningSecret === 'string' ? source.webhookSigningSecret.trim() : undefined
    if (!token && !clientId) throw new Error('Brandfetch bearer token or Client ID is required.')
    return { ...(token ? { token } : {}), clientId, webhookSigningSecret }
  }
  throw new Error('Brandfetch bearer token or Client ID is required.')
}

function requireBearer(auth: { token?: string }): string {
  if (!auth.token) throw new Error('Brandfetch bearer token is required for this action.')
  return auth.token
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) if (hasValue(value)) result[key] = value
  return result
}

function parseJsonObject(value: unknown, label: string): JsonObject {
  if (!hasValue(value)) return {}
  if (isObject(value)) return value
  if (typeof value !== 'string') throw new Error(`${label} must be a JSON object.`)
  const text = value.trim()
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    if (!isObject(parsed)) throw new Error()
    return parsed
  } catch {
    throw new Error(`${label} must be a valid JSON object.`)
  }
}

function stringList(value: unknown, label: string): string[] {
  if (!hasValue(value)) return []
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    if (text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text)
        if (!Array.isArray(parsed)) throw new Error()
        return parsed.map(item => String(item).trim()).filter(Boolean)
      } catch {
        throw new Error(`${label} must be a valid JSON array or comma-separated string.`)
      }
    }
    return text.split(',').map(item => item.trim()).filter(Boolean)
  }
  throw new Error(`${label} must be a JSON array or comma-separated string.`)
}

function addQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    url.searchParams.set(key, String(value))
  }
}

function encodePath(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} is required.`)
  return encodeURIComponent(value.trim())
}

function encodeLogoSegment(value: unknown, label: string): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error(`${label} is required.`)
  return encodeURIComponent(text).replace(/%2F/gi, '/')
}

function headerValue(headers: Record<string, unknown> | undefined, name: string): string | undefined {
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === lower && hasValue(value)) return String(value)
  }
  return undefined
}

function webhookBody(context: { payload?: unknown }): JsonObject {
  const payload = isObject(context.payload) ? context.payload : {}
  const body = payload.body
  return isObject(body) ? body : payload
}

function rawWebhookBody(context: { payload?: unknown }, body: JsonObject): { rawBody: string; exactRawBody: boolean } {
  const payload = isObject(context.payload) ? context.payload : {}
  const raw = payload.rawBody ?? payload.raw
  if (typeof raw === 'string') return { rawBody: raw, exactRawBody: true }
  return { rawBody: JSON.stringify(body), exactRawBody: false }
}

function hashForAlgorithm(value: string | undefined): 'SHA-256' | 'SHA-384' | 'SHA-512' {
  const normalized = String(value || 'sha256').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (normalized.includes('sha512')) return 'SHA-512'
  if (normalized.includes('sha384')) return 'SHA-384'
  return 'SHA-256'
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function hmacHex(secret: string, payload: string, algorithm: string | undefined): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: hashForAlgorithm(algorithm) }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  return bytesToHex(new Uint8Array(signature))
}

function parseWebhookSignatures(value: string | undefined): string[] {
  return String(value || '')
    .split(',')
    .map(part => part.trim())
    .map(part => part.includes('=') ? part.slice(part.indexOf('=') + 1).trim() : part)
    .filter(Boolean)
}

async function brandfetchRequest(authInput: unknown, path: string, options: { method?: string; query?: JsonObject; body?: unknown; accept?: string; useClientIdOnly?: boolean } = {}): Promise<unknown> {
  const auth = getAuth(authInput)
  const method = (options.method ?? 'GET').toUpperCase()
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/^https?:\/\//i.test(normalizedPath) || normalizedPath.startsWith('//')) throw new Error('Brandfetch API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) throw new Error('Brandfetch API path must not contain encoded dot, slash, or backslash characters.')
  const url = new URL(`${BASE_URL}${normalizedPath}`)
  if (url.origin !== BASE_URL) throw new Error('Brandfetch API path escaped the api.brandfetch.io host.')
  addQuery(url, options.query)
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const headers: Record<string, string> = { Accept: options.accept ?? 'application/json' }
  if (!options.useClientIdOnly) headers.Authorization = `Bearer ${requireBearer(auth)}`
  if (hasBody) headers['Content-Type'] = 'application/json'
  const response = await fetch(url.toString(), { method, redirect: 'manual', headers, ...(hasBody ? { body: JSON.stringify(options.body) } : {}) })
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel().catch(() => {}); throw new Error(`Brandfetch rejected redirect (${response.status}).`) }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Brandfetch API error (${response.status}).`) }
  const text = await response.text()
  let payload: unknown = text
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try { payload = text ? JSON.parse(text) : null } catch { payload = { body: text } }
  }
  return payload
}

async function brandfetchGraphqlRequest(authInput: unknown, query: string, variables?: JsonObject): Promise<unknown> {
  const token = requireBearer(getAuth(authInput))
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(clean({ query, variables: variables ?? {} })),
  })
  if (response.status >= 300 && response.status < 400) { await response.body?.cancel().catch(() => {}); throw new Error(`Brandfetch rejected redirect (${response.status}).`) }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`Brandfetch GraphQL error (${response.status}).`) }
  const text = await response.text()
  let payload: unknown = text
  try { payload = text ? JSON.parse(text) : null } catch { payload = { body: text } }
  if (isObject(payload) && Array.isArray(payload.errors) && payload.errors.length) {
    throw new Error(`Brandfetch GraphQL request failed (${response.status}).`)
  }
  return payload
}

function buildLogoUrl(authInput: unknown, props: JsonObject): string {
  const auth = getAuth(authInput)
  const clientId = String(props.clientId || auth.clientId || '').trim()
  if (!clientId) throw new Error('Brandfetch Client ID is required to build Logo API URLs.')
  const identifierType = String(props.identifierType || 'auto')
  const variant = String(props.variant || 'icon')
  const format = String(props.format || '').trim()
  const segments: string[] = []
  if (identifierType !== 'auto') segments.push(identifierType)
  segments.push(encodeLogoSegment(props.identifier, 'Identifier'))
  if (hasValue(props.theme) && props.theme !== 'auto') segments.push('theme', encodeLogoSegment(props.theme, 'Theme'))
  if (hasValue(props.fallback) && props.fallback !== 'default') segments.push('fallback', encodeLogoSegment(props.fallback, 'Fallback'))
  if (hasValue(props.height)) segments.push('h', encodeLogoSegment(props.height, 'Height'))
  if (hasValue(props.width)) segments.push('w', encodeLogoSegment(props.width, 'Width'))
  segments.push(`${encodeLogoSegment(variant, 'Variant')}${format ? `.${format}` : ''}`)
  const url = new URL(`${LOGO_CDN_URL}/${segments.join('/')}`)
  url.searchParams.set('c', clientId)
  return url.toString()
}

async function verifyWebhook(authInput: unknown, headers: Record<string, unknown> | undefined, rawBody: string, overrideSecret?: unknown): Promise<boolean | undefined> {
  const auth = getAuth(authInput)
  const secret = String(overrideSecret || (auth as { webhookSigningSecret?: string }).webhookSigningSecret || '').trim()
  if (!secret) return undefined
  const webhookId = headerValue(headers, 'Webhook-Id')
  const timestamp = headerValue(headers, 'Webhook-Timestamp')
  const signatureHeader = headerValue(headers, 'Webhook-Signature')
  if (!webhookId || !timestamp || !signatureHeader || !rawBody) return false
  const expected = await hmacHex(secret, `${webhookId}.${timestamp}.${rawBody}`, headerValue(headers, 'Webhook-Signature-Algorithm'))
  return parseWebhookSignatures(signatureHeader).some(signature => signature === expected)
}

const getBrand = createAction({
  name: 'get_brand',
  displayName: 'Get Brand',
  description: 'Get brand assets and firmographics using Brandfetch auto-detection.',
  requireAuth: true,
  props: {
    identifier: Property.ShortText({ displayName: 'Identifier', description: 'Domain, Brand ID, stock/ETF ticker, ISIN, or crypto symbol.', required: true }),
    allowNsfw: Property.Checkbox({ displayName: 'Allow NSFW', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return brandfetchRequest(context.auth, `/v2/brands/${encodePath(props.identifier, 'Identifier')}`, { query: clean({ allowNsfw: props.allowNsfw }) })
  },
})

const getBrandByDomain = createAction({
  name: 'get_brand_by_domain',
  displayName: 'Get Brand By Domain',
  description: 'Get logos, colors, fonts, images, descriptions, and firmographics for a domain.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Domain such as nike.com.', required: true }),
    allowNsfw: Property.Checkbox({ displayName: 'Allow NSFW', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return brandfetchRequest(context.auth, `/v2/brands/domain/${encodePath(props.domain, 'Domain')}`, { query: clean({ allowNsfw: props.allowNsfw }) })
  },
})

const getBrandByTicker = createAction({
  name: 'get_brand_by_ticker',
  displayName: 'Get Brand By Ticker',
  description: 'Get Brandfetch brand assets and firmographics for a stock or ETF ticker.',
  requireAuth: true,
  props: {
    ticker: Property.ShortText({ displayName: 'Ticker', required: true }),
    allowNsfw: Property.Checkbox({ displayName: 'Allow NSFW', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return brandfetchRequest(context.auth, `/v2/brands/ticker/${encodePath(props.ticker, 'Ticker')}`, { query: clean({ allowNsfw: props.allowNsfw }) })
  },
})

const getBrandByIsin = createAction({
  name: 'get_brand_by_isin',
  displayName: 'Get Brand By ISIN',
  description: 'Get Brandfetch brand assets and firmographics for an ISIN code.',
  requireAuth: true,
  props: {
    isin: Property.ShortText({ displayName: 'ISIN', description: 'Example: US6541061031.', required: true }),
    allowNsfw: Property.Checkbox({ displayName: 'Allow NSFW', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return brandfetchRequest(context.auth, `/v2/brands/isin/${encodePath(props.isin, 'ISIN')}`, { query: clean({ allowNsfw: props.allowNsfw }) })
  },
})

const getBrandByCrypto = createAction({
  name: 'get_brand_by_crypto',
  displayName: 'Get Brand By Crypto',
  description: 'Get Brandfetch brand assets and firmographics for a crypto symbol.',
  requireAuth: true,
  props: {
    symbol: Property.ShortText({ displayName: 'Crypto Symbol', description: 'Example: BTC or ETH.', required: true }),
    allowNsfw: Property.Checkbox({ displayName: 'Allow NSFW', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return brandfetchRequest(context.auth, `/v2/brands/crypto/${encodePath(props.symbol, 'Crypto Symbol')}`, { query: clean({ allowNsfw: props.allowNsfw }) })
  },
})

const getBrandContext = createAction({
  name: 'get_brand_context',
  displayName: 'Get Brand Context',
  description: 'Get structured identity, positioning, target audience, voice, and style for a domain.',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Domain such as brandfetch.com.', required: true }),
    format: Property.StaticDropdown({ displayName: 'Format', required: false, defaultValue: 'json', options: { options: [{ label: 'JSON', value: 'json' }, { label: 'Markdown', value: 'markdown' }] } }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return brandfetchRequest(context.auth, `/v2/context/${encodePath(props.domain, 'Domain')}`, { accept: props.format === 'markdown' ? 'text/markdown' : 'application/json' })
  },
})

const searchBrands = createAction({
  name: 'search_brands',
  displayName: 'Search Brands',
  description: 'Search Brandfetch brands by company name using the configured client ID.',
  requireAuth: true,
  props: {
    name: Property.ShortText({ displayName: 'Name', description: 'Company or brand name.', required: true }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    if (!auth.clientId) throw new Error('Brandfetch Client ID is required for Brand Search API.')
    const props = context.propsValue as JsonObject
    return brandfetchRequest(context.auth, `/v2/search/${encodePath(props.name, 'Name')}`, { query: { c: auth.clientId }, useClientIdOnly: true })
  },
})

const buildLogoApiUrl = createAction({
  name: 'build_logo_api_url',
  displayName: 'Build Logo API URL',
  description: 'Build an embeddable Brandfetch Logo API URL. Brandfetch requires direct embedding and does not permit programmatic logo scraping.',
  requireAuth: true,
  props: {
    identifierType: Property.StaticDropdown({
      displayName: 'Identifier Type',
      required: true,
      defaultValue: 'domain',
      options: {
        options: [
          { label: 'Domain', value: 'domain' },
          { label: 'Ticker', value: 'ticker' },
          { label: 'Crypto', value: 'crypto' },
          { label: 'ISIN', value: 'isin' },
          { label: 'Auto-detect legacy route', value: 'auto' },
        ],
      },
    }),
    identifier: Property.ShortText({ displayName: 'Identifier', description: 'Domain, ticker, crypto symbol, or ISIN.', required: true }),
    variant: Property.StaticDropdown({
      displayName: 'Logo Variant',
      required: true,
      defaultValue: 'icon',
      options: { options: [{ label: 'Icon', value: 'icon' }, { label: 'Symbol', value: 'symbol' }, { label: 'Logo', value: 'logo' }] },
    }),
    format: Property.StaticDropdown({
      displayName: 'Format',
      required: false,
      options: { options: [{ label: 'Default WebP', value: '' }, { label: 'PNG', value: 'png' }, { label: 'JPG', value: 'jpg' }, { label: 'SVG', value: 'svg' }] },
    }),
    theme: Property.StaticDropdown({
      displayName: 'Theme',
      required: false,
      options: { options: [{ label: 'Automatic', value: 'auto' }, { label: 'Light', value: 'light' }, { label: 'Dark', value: 'dark' }] },
    }),
    fallback: Property.StaticDropdown({
      displayName: 'Fallback',
      required: false,
      options: { options: [{ label: 'Default', value: 'default' }, { label: 'Lettermark', value: 'lettermark' }, { label: '404', value: '404' }] },
    }),
    width: Property.Number({ displayName: 'Width', required: false }),
    height: Property.Number({ displayName: 'Height', required: false }),
    clientId: Property.ShortText({ displayName: 'Client ID Override', description: 'Defaults to the connection Client ID.', required: false }),
  },
  async run(context) {
    const url = buildLogoUrl(context.auth, context.propsValue as JsonObject)
    return { url, html: `<img src="${url}" alt="Logo by Brandfetch" />` }
  },
})

const createTransactionBrand = createAction({
  name: 'create_transaction_brand',
  displayName: 'Create Transaction Brand',
  description: 'Submit transaction data to Brandfetch Transaction API for merchant brand matching.',
  requireAuth: true,
  props: {
    body: Property.Json({ displayName: 'Transaction Body', description: 'Official Brandfetch Transaction API request body.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { body: unknown }
    return brandfetchRequest(context.auth, '/v2/brands/transaction', { method: 'POST', body: props.body })
  },
})

const createWebhook = createAction({
  name: 'create_webhook',
  displayName: 'Create Webhook',
  description: 'Create a Brandfetch webhook endpoint through the official GraphQL createWebhook mutation.',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'Webhook URL', description: 'Must be a publicly accessible HTTPS URL.', required: true }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    events: Property.ShortText({ displayName: 'Events CSV or JSON Array', description: `Examples: ${BRAND_WEBHOOK_EVENTS.join(', ')}`, required: true, defaultValue: 'brand.updated,brand.verified' }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const input = clean({
      url: props.url,
      description: props.description,
      events: stringList(props.events, 'Events'),
    })
    return brandfetchGraphqlRequest(context.auth, `mutation CreateWebhook($input: CreateWebhookInput!) {
  createWebhook(input: $input) {
    code
    message
    success
    webhook {
      urn
      enabled
    }
  }
}`, { input })
  },
})

const updateWebhook = createAction({
  name: 'update_webhook',
  displayName: 'Update Webhook',
  description: 'Update Brandfetch webhook settings through the official GraphQL updateWebhook mutation.',
  requireAuth: true,
  props: {
    webhookUrn: Property.ShortText({ displayName: 'Webhook URN', required: true }),
    url: Property.ShortText({ displayName: 'Webhook URL', required: false }),
    description: Property.ShortText({ displayName: 'Description', required: false }),
    enabled: Property.Checkbox({ displayName: 'Enabled', required: false }),
    events: Property.ShortText({ displayName: 'Events CSV or JSON Array', description: 'Leave blank to keep current event subscriptions.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    const input = clean({
      urn: props.webhookUrn,
      url: props.url,
      description: props.description,
      enabled: props.enabled,
      events: stringList(props.events, 'Events'),
    })
    return brandfetchGraphqlRequest(context.auth, `mutation UpdateWebhook($input: UpdateWebhookInput!) {
  updateWebhook(input: $input) {
    code
    message
    success
    webhook {
      urn
      enabled
    }
  }
}`, { input })
  },
})

const addWebhookSubscriptions = createAction({
  name: 'add_webhook_subscriptions',
  displayName: 'Add Webhook Subscriptions',
  description: 'Subscribe a Brandfetch webhook to brand URNs through the GraphQL addWebhookSubscriptions mutation.',
  requireAuth: true,
  props: {
    webhookUrn: Property.ShortText({ displayName: 'Webhook URN', required: true }),
    subscriptions: Property.LongText({ displayName: 'Brand URNs CSV or JSON Array', description: 'Example: urn:brandfetch:brand:idL0iThUh6.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return brandfetchGraphqlRequest(context.auth, `mutation AddWebhookSubscriptions($webhookUrn: URN!, $subscriptions: [URN!]!) {
  addWebhookSubscriptions(webhook: $webhookUrn, subscriptions: $subscriptions) {
    code
    message
    success
    webhook {
      urn
    }
  }
}`, { webhookUrn: props.webhookUrn, subscriptions: stringList(props.subscriptions, 'Brand URNs') })
  },
})

const getWebhookDeliveries = createAction({
  name: 'get_webhook_deliveries',
  displayName: 'Get Webhook Deliveries',
  description: 'Retrieve Brandfetch webhook delivery attempts and endpoint responses from the 30-day delivery history.',
  requireAuth: true,
  props: {
    webhookUrn: Property.ShortText({ displayName: 'Webhook URN', required: true }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return brandfetchGraphqlRequest(context.auth, `query RetrieveWebhookDeliveries($webhookUrn: URN!) {
  webhook(urn: $webhookUrn) {
    url
    urn
    description
    enabled
    deliveries {
      totalCount
      edges {
        node {
          createdAt
          deliveredAt
          status
          result {
            body
            message
            statusCode
          }
        }
      }
    }
  }
}`, { webhookUrn: props.webhookUrn })
  },
})

const customGraphqlCall = createAction({
  name: 'custom_graphql_call',
  displayName: 'Custom GraphQL Call',
  description: 'Run a bounded Brandfetch GraphQL query or mutation using the connection bearer token.',
  requireAuth: true,
  props: {
    query: Property.LongText({ displayName: 'GraphQL Query or Mutation', required: true }),
    variables: Property.Json({ displayName: 'Variables', required: false }),
  },
  async run(context) {
    const props = context.propsValue as JsonObject
    return brandfetchGraphqlRequest(context.auth, String(props.query || ''), parseJsonObject(props.variables, 'Variables'))
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom call to api.brandfetch.io. The bearer token is added automatically.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: CUSTOM_METHODS.map(method => ({ label: method, value: method })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /v2/brands/domain/nike.com.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; queryParams?: JsonObject; body?: unknown }
    return brandfetchRequest(context.auth, props.path, { method: props.method, query: isObject(props.queryParams) ? props.queryParams : undefined, body: props.body })
  },
})

async function filteredWebhookEvents(context: any, defaultEventTypes?: string[]) {
  const props = context.propsValue as JsonObject
  const body = webhookBody(context)
  const headers = isObject(context.payload?.headers) ? context.payload.headers : undefined
  const raw = rawWebhookBody(context, body)
  const signatureVerified = await verifyWebhook(context.auth, headers, raw.rawBody, props.webhookSigningSecret)
  if (props.requireValidSignature === true && (signatureVerified !== true || !raw.exactRawBody)) {
    throw new Error('Brandfetch webhook signature verification failed or exact raw body was unavailable.')
  }
  const eventType = typeof body.type === 'string' ? body.type : ''
  const allowed = stringList(props.eventTypes, 'Event Types')
  const filters = allowed.length ? allowed : defaultEventTypes
  if (filters?.length && !filters.includes(eventType)) return []
  return [{
    ...body,
    _event_type: eventType,
    _webhook_id: headerValue(headers, 'Webhook-Id'),
    _signature_header_present: Boolean(headerValue(headers, 'Webhook-Signature')),
    _exact_raw_body_available: raw.exactRawBody,
    ...(signatureVerified !== undefined ? { _signature_verified: signatureVerified } : {}),
  }]
}

function brandfetchWebhookTrigger(name: string, displayName: string, description: string, eventTypes?: string[]) {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {
      eventTypes: Property.ShortText({ displayName: 'Event Types CSV or JSON Array', description: 'Leave blank to use this trigger default event types.', required: false }),
      requireValidSignature: Property.Checkbox({ displayName: 'Require Valid Signature', description: 'Requires exact raw body plus Brandfetch webhook signature headers.', required: false, defaultValue: false }),
      webhookSigningSecret: Property.ShortText({ displayName: 'Webhook Signing Secret Override', required: false }),
    },
    sampleData: {
      type: eventTypes?.[0] ?? 'brand.updated',
      urn: 'urn:brandfetch:event:example',
      data: {
        brand: {
          urn: 'urn:brandfetch:brand:idL0iThUh6',
          domain: 'brandfetch.com',
        },
        delta: [{ field: 'logos', operation: 'updated' }],
      },
      _signature_verified: true,
    },
    async onEnable(context) {
      await context.store.put(`${name}:webhookUrl`, context.webhookUrl)
    },
    async onDisable(context) {
      await context.store.delete(`${name}:webhookUrl`)
    },
    async run(context) {
      return filteredWebhookEvents(context, eventTypes)
    },
  })
}

const webhookEventReceived = brandfetchWebhookTrigger('webhook_event_received', 'Webhook Event Received', 'Receive any manually configured Brandfetch webhook event. Signature verification is available only when exact raw body is present.')
const brandUpdatedWebhook = brandfetchWebhookTrigger('brand_updated_webhook', 'Brand Updated Webhook', 'Receive Brandfetch brand.updated webhook events.', ['brand.updated'])
const brandVerifiedWebhook = brandfetchWebhookTrigger('brand_verified_webhook', 'Brand Verified Webhook', 'Receive Brandfetch brand.verified webhook events.', ['brand.verified'])
const brandClaimedWebhook = brandfetchWebhookTrigger('brand_claimed_webhook', 'Brand Claimed Webhook', 'Receive Brandfetch brand.claimed webhook events.', ['brand.claimed'])
const brandDeletedWebhook = brandfetchWebhookTrigger('brand_deleted_webhook', 'Brand Deleted Webhook', 'Receive Brandfetch brand.deleted webhook events.', ['brand.deleted'])
const brandCompanyUpdatedWebhook = brandfetchWebhookTrigger('brand_company_updated_webhook', 'Brand Company Updated Webhook', 'Receive Brandfetch brand.company.updated webhook events.', ['brand.company.updated'])

export const brandfetch = createPiece({
  displayName: 'Brandfetch',
  description: 'Brand assets, firmographics, context, Logo API links, GraphQL webhooks, and transaction brand matching from Brandfetch.',
  logoUrl: 'https://weavz.io/integrations/brandfetch.svg',
  authors: [],
  categories: [PieceCategory.MARKETING, PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Brandfetch Credentials',
    description: 'Use a Brandfetch bearer token for Brand, Context, Transaction, and GraphQL APIs. Client ID is used for Brand Search and Logo API URLs.',
    required: true,
    props: {
      token: PieceAuth.SecretText({ displayName: 'Bearer Token', required: false }),
      clientId: Property.ShortText({ displayName: 'Client ID', description: 'Required only for Brand Search API.', required: false }),
      webhookSigningSecret: PieceAuth.SecretText({ displayName: 'Webhook Signing Secret', description: 'Optional shared secret for verifying inbound Brandfetch webhook payloads.', required: false }),
    },
  }),
  actions: [
    getBrand,
    getBrandByDomain,
    getBrandByTicker,
    getBrandByIsin,
    getBrandByCrypto,
    getBrandContext,
    searchBrands,
    buildLogoApiUrl,
    createTransactionBrand,
    createWebhook,
    updateWebhook,
    addWebhookSubscriptions,
    getWebhookDeliveries,
    customGraphqlCall,
    customApiCall,
  ],
  triggers: [
    webhookEventReceived,
    brandUpdatedWebhook,
    brandVerifiedWebhook,
    brandClaimedWebhook,
    brandDeletedWebhook,
    brandCompanyUpdatedWebhook,
  ],
})
