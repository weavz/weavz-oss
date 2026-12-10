import { createAction, createPiece, createTrigger, PieceAuth, Property, TriggerStrategy } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

type JsonObject = Record<string, unknown>
type SimilarwebContext = {
  auth?: unknown
  propsValue: JsonObject
  payload?: unknown
  webhookUrl?: string
  store: { get(key: string): Promise<unknown>; put(key: string, value: unknown): Promise<void>; delete(key: string): Promise<void> }
}

const BASE_URL = 'https://api.similarweb.com'
const CUSTOM_METHODS = ['GET', 'POST', 'PUT', 'DELETE'] as const

// Official Similarweb API docs checked 2026-06-20:
// https://developers.similarweb.com/
// https://developers.similarweb.com/docs/getting-started
// https://developers.similarweb.com/docs/check-capabilities
// https://developers.similarweb.com/reference/visits
// https://developers.similarweb.com/reference/bounce-rate
// https://developers.similarweb.com/reference/pages-per-visit
// https://developers.similarweb.com/reference/average-visit-duration-all-traffic
// https://developers.similarweb.com/reference/desktop-marketing-channels-1
// https://developers.similarweb.com/reference/geography
// https://developers.similarweb.com/docs/how-to-subscribe-to-webhook-notifications
// REST version anchor: documented v1/v4/v5 endpoints on api.similarweb.com.

function isObject(value: unknown): value is JsonObject {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

function getApiKey(auth: unknown): string {
  if (typeof auth === 'string' && auth.trim()) return auth.trim()
  if (isObject(auth) && typeof auth.apiKey === 'string') return auth.apiKey.trim()
  if (isObject(auth) && isObject(auth.props) && typeof auth.props.apiKey === 'string') return auth.props.apiKey.trim()
  throw new Error('Similarweb API key is required.')
}

function encodeDomain(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Domain name is required.')
  const normalized = value.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0]
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(normalized)) throw new Error('Domain must be a host name such as example.com, without protocol or path.')
  return encodeURIComponent(normalized.toLowerCase())
}

function clean(values: JsonObject): JsonObject {
  const result: JsonObject = {}
  for (const [key, value] of Object.entries(values)) if (hasValue(value)) result[key] = value
  return result
}

function addQuery(url: URL, query?: JsonObject) {
  for (const [key, value] of Object.entries(query ?? {})) {
    if (!hasValue(value)) continue
    if (Array.isArray(value)) {
      for (const item of value) if (hasValue(item)) url.searchParams.append(key, String(item))
    } else {
      url.searchParams.set(key, String(value))
    }
  }
}

async function similarwebRequest(apiKey: string, path: string, options: { method?: string; query?: JsonObject; body?: unknown } = {}): Promise<unknown> {
  const method = (options.method ?? 'GET').toUpperCase()
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (/^https?:\/\//i.test(normalizedPath) || normalizedPath.startsWith('//')) throw new Error('Similarweb API path must be relative.')
  if (/%(?:2e|2f|5c)/i.test(normalizedPath)) throw new Error('Similarweb API path must not contain encoded dot, slash, or backslash characters.')
  const url = new URL(`${BASE_URL}${normalizedPath}`)
  if (url.origin !== BASE_URL) throw new Error('Similarweb API path escaped the api.similarweb.com host.')
  url.searchParams.set('api_key', apiKey)
  addQuery(url, options.query)
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD'
  const response = await fetch(url.toString(), {
    method,
    headers: { Accept: 'application/json', ...(hasBody ? { 'Content-Type': 'application/json' } : {}) },
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  let payload: unknown = { success: true, status: response.status }
  if (text) {
    try { payload = JSON.parse(text) } catch { payload = { body: text } }
  }
  if (!response.ok) {
    const message = isObject(payload) ? String(payload.message ?? payload.error ?? JSON.stringify(payload)) : String(payload)
    throw new Error(`Similarweb API error (${response.status}): ${message}`)
  }
  return payload
}

const auth = PieceAuth.SecretText({
  displayName: 'API Key',
  description: 'Similarweb API key. Similarweb API access is subscription-gated.',
  required: true,
  validate: async ({ auth }) => {
    try {
      await similarwebRequest(getApiKey(auth), '/capabilities')
      return { valid: true }
    } catch (error) {
      return { valid: false, error: `Failed to validate Similarweb API key: ${error instanceof Error ? error.message : 'Unknown error'}` }
    }
  },
})

const dateProps = {
  startDate: Property.ShortText({ displayName: 'Start Date', description: 'Start month in YYYY-MM format.', required: false }),
  endDate: Property.ShortText({ displayName: 'End Date', description: 'End month in YYYY-MM format.', required: false }),
  country: Property.ShortText({ displayName: 'Country', description: 'Two-letter country code, or world for worldwide.', required: true, defaultValue: 'world' }),
  granularity: Property.StaticDropdown({
    displayName: 'Granularity',
    required: true,
    defaultValue: 'monthly',
    options: { options: [{ label: 'Daily', value: 'daily' }, { label: 'Weekly', value: 'weekly' }, { label: 'Monthly', value: 'monthly' }] },
  }),
  mainDomainOnly: Property.Checkbox({ displayName: 'Main Domain Only', required: false, defaultValue: false }),
  showVerified: Property.Checkbox({ displayName: 'Show Verified', description: 'Show shared Google Analytics data when available.', required: false, defaultValue: false }),
  monthToDate: Property.Checkbox({ displayName: 'Month To Date', description: 'Only for daily granularity; may cost additional credits.', required: false, defaultValue: false }),
  engagedOnly: Property.Checkbox({ displayName: 'Engaged Visits Only', required: false, defaultValue: false }),
}

function engagementQuery(props: JsonObject): JsonObject {
  return clean({
    start_date: props.startDate,
    end_date: props.endDate,
    country: props.country ?? 'world',
    granularity: props.granularity ?? 'monthly',
    main_domain_only: props.mainDomainOnly,
    format: 'json',
    show_verified: props.showVerified,
    mtd: props.monthToDate,
    engaged_only: props.engagedOnly,
  })
}

function metricAction(name: string, displayName: string, description: string, suffix: string) {
  return createAction({
    name,
    displayName,
    description,
    requireAuth: true,
    props: {
      domainName: Property.ShortText({ displayName: 'Domain Name', description: 'Website domain such as example.com. Do not include protocol or path.', required: true }),
      ...dateProps,
    },
    async run(context) {
      const props = context.propsValue as unknown as JsonObject
      return similarwebRequest(getApiKey(context.auth), `/v1/website/${encodeDomain(props.domainName)}/total-traffic-and-engagement/${suffix}`, { query: engagementQuery(props) })
    },
  })
}

const validateConnection = createAction({
  name: 'validate_connection',
  displayName: 'Validate Connection',
  description: 'Validate the API key by checking Similarweb account capabilities.',
  requireAuth: true,
  props: {},
  async run(context) { return similarwebRequest(getApiKey(context.auth), '/capabilities') },
})

const checkCapabilities = createAction({
  name: 'check_capabilities',
  displayName: 'Check Capabilities',
  description: 'Get available countries, data ranges, and account-level remaining credits.',
  requireAuth: true,
  props: {},
  async run(context) { return similarwebRequest(getApiKey(context.auth), '/capabilities') },
})

const checkUserUsage = createAction({
  name: 'check_user_usage',
  displayName: 'Check User Usage',
  description: 'Get the current user credit allowance and remaining credits.',
  requireAuth: true,
  props: {},
  async run(context) { return similarwebRequest(getApiKey(context.auth), '/user-capabilities') },
})

const trafficSources = createAction({
  name: 'get_desktop_traffic_sources',
  displayName: 'Get Desktop Traffic Sources',
  description: 'Get desktop traffic sources by marketing channel for a domain.',
  requireAuth: true,
  props: {
    domainName: Property.ShortText({ displayName: 'Domain Name', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: true, defaultValue: 'world' }),
    mainDomainOnly: Property.Checkbox({ displayName: 'Main Domain Only', required: false, defaultValue: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
    sort: Property.ShortText({ displayName: 'Sort', required: false }),
    ascending: Property.Checkbox({ displayName: 'Ascending', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return similarwebRequest(getApiKey(context.auth), `/v4/website/${encodeDomain(props.domainName)}/traffic-sources/overview`, {
      query: clean({ start_date: props.startDate, end_date: props.endDate, country: props.country ?? 'world', main_domain_only: props.mainDomainOnly, format: 'json', limit: props.limit ?? 100, offset: props.offset ?? 0, sort: props.sort, asc: props.ascending }),
    })
  },
})

const trafficByCountry = createAction({
  name: 'get_desktop_traffic_by_country',
  displayName: 'Get Desktop Traffic By Country',
  description: 'Get desktop traffic share, visits, engagement, and rank broken down by country.',
  requireAuth: true,
  props: {
    domainName: Property.ShortText({ displayName: 'Domain Name', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    mainDomainOnly: Property.Checkbox({ displayName: 'Main Domain Only', required: false, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return similarwebRequest(getApiKey(context.auth), `/v4/website/${encodeDomain(props.domainName)}/geo/traffic-by-country`, { query: clean({ start_date: props.startDate, end_date: props.endDate, main_domain_only: props.mainDomainOnly, format: 'json' }) })
  },
})

const referrals = createAction({
  name: 'get_desktop_referrals',
  displayName: 'Get Desktop Referrals',
  description: 'Get referring websites, traffic share, change, and referral visits for a domain.',
  requireAuth: true,
  props: {
    domainName: Property.ShortText({ displayName: 'Domain Name', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', required: false }),
    endDate: Property.ShortText({ displayName: 'End Date', required: false }),
    country: Property.ShortText({ displayName: 'Country', required: true, defaultValue: 'world' }),
    mainDomainOnly: Property.Checkbox({ displayName: 'Main Domain Only', required: false, defaultValue: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as JsonObject
    return similarwebRequest(getApiKey(context.auth), `/v4/website/${encodeDomain(props.domainName)}/traffic-sources/referrals`, { query: clean({ start_date: props.startDate, end_date: props.endDate, country: props.country ?? 'world', main_domain_only: props.mainDomainOnly, format: 'json', limit: props.limit ?? 100, offset: props.offset ?? 0 }) })
  },
})

const subscribeWebhook = createAction({
  name: 'subscribe_webhook',
  displayName: 'Subscribe Webhook',
  description: 'Create a Similarweb daily or monthly data-release webhook subscription for a URL.',
  requireAuth: true,
  props: {
    webhookEventType: Property.StaticDropdown({ displayName: 'Webhook Event Type', required: true, defaultValue: 'Daily', options: { options: [{ label: 'Daily', value: 'Daily' }, { label: 'Monthly', value: 'Monthly' }] } }),
    url: Property.ShortText({ displayName: 'Webhook URL', description: 'HTTPS endpoint to receive POST notifications. Similarweb limits URLs to 255 characters.', required: true }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { webhookEventType: string; url: string }
    return similarwebRequest(getApiKey(context.auth), '/v1/webhooks/subscribe', { method: 'POST', body: { webhook_event_type: props.webhookEventType, url: props.url } })
  },
})

const listWebhookSubscriptions = createAction({
  name: 'list_webhook_subscriptions',
  displayName: 'List Webhook Subscriptions',
  description: 'List Similarweb webhook subscriptions for the account.',
  requireAuth: true,
  props: {},
  async run(context) { return similarwebRequest(getApiKey(context.auth), '/v1/webhooks/subscriptions') },
})

const unsubscribeWebhook = createAction({
  name: 'unsubscribe_webhook',
  displayName: 'Unsubscribe Webhook',
  description: 'Delete a Similarweb webhook subscription by subscription ID.',
  requireAuth: true,
  props: {
    subscriptionId: Property.ShortText({ displayName: 'Subscription ID', required: true }),
    confirm: Property.Checkbox({ displayName: 'Confirm Unsubscribe', required: true, defaultValue: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { subscriptionId: string; confirm?: boolean }
    if (props.confirm !== true) throw new Error('Set Confirm Unsubscribe to true before deleting the webhook subscription.')
    return similarwebRequest(getApiKey(context.auth), `/v1/webhooks/unsubscribe/${encodeURIComponent(props.subscriptionId)}`, { method: 'PUT' })
  },
})

const customApiCall = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a guarded custom call to api.similarweb.com. The API key is added automatically.',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({ displayName: 'Method', required: true, defaultValue: 'GET', options: { options: CUSTOM_METHODS.map(method => ({ label: method, value: method })) } }),
    path: Property.ShortText({ displayName: 'Path', description: 'Relative path such as /v1/website/example.com/total-traffic-and-engagement/visits.', required: true }),
    queryParams: Property.Json({ displayName: 'Query Parameters', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as { method: string; path: string; queryParams?: JsonObject; body?: unknown }
    return similarwebRequest(getApiKey(context.auth), props.path, { method: props.method, query: isObject(props.queryParams) ? props.queryParams : undefined, body: props.body })
  },
})

function webhookBody(context: SimilarwebContext): JsonObject {
  const payload = isObject(context.payload) ? context.payload : {}
  return isObject(payload.body) ? payload.body : payload
}

function webhookDedupeKey(body: JsonObject): string {
  return `similarweb:${body.subscription_id ?? 'subscription'}:${body.webhook_event_type ?? 'event'}:${body.latest_data_available ?? body.created ?? JSON.stringify(body).slice(0, 120)}`
}

function dataReleaseTrigger(name: string, displayName: string, description: string, eventType?: 'Daily' | 'Monthly') {
  return createTrigger({
    name,
    displayName,
    description,
    type: TriggerStrategy.WEBHOOK,
    requireAuth: true,
    props: {},
    sampleData: { subscription_id: '1hb87575e7-b56e-45e4-9d3534569bcb9c90', latest_data_available: '10/19/2023', webhook_event_type: eventType ?? 'Daily', created: 1634629790, text: 'Hi! New daily data is available. The latest day is 19/10/2023' },
    async onEnable(context) {
      const ctx = context as unknown as SimilarwebContext
      if (!eventType) {
        await ctx.store.put('webhookUrl', ctx.webhookUrl)
        return
      }
      if (!ctx.webhookUrl) throw new Error('Webhook URL is required to subscribe Similarweb notifications.')
      const response = await similarwebRequest(getApiKey(ctx.auth), '/v1/webhooks/subscribe', { method: 'POST', body: { webhook_event_type: eventType, url: ctx.webhookUrl } })
      if (isObject(response) && response.subscription_id) await ctx.store.put(`${name}:subscriptionId`, response.subscription_id)
      await ctx.store.put('webhookUrl', ctx.webhookUrl)
    },
    async onDisable(context) {
      const ctx = context as unknown as SimilarwebContext
      const subscriptionId = await ctx.store.get(`${name}:subscriptionId`)
      if (typeof subscriptionId === 'string' && subscriptionId) await similarwebRequest(getApiKey(ctx.auth), `/v1/webhooks/unsubscribe/${encodeURIComponent(subscriptionId)}`, { method: 'PUT' })
      await ctx.store.delete(`${name}:subscriptionId`)
      await ctx.store.delete('webhookUrl')
    },
    async run(context) {
      const body = webhookBody(context as unknown as SimilarwebContext)
      if (eventType && String(body.webhook_event_type ?? '').toLowerCase() !== eventType.toLowerCase()) return []
      return [{ ...body, _dedupe_key: webhookDedupeKey(body) }]
    },
  })
}

export const similarweb = createPiece({
  displayName: 'Similarweb',
  description: 'Website traffic, engagement, referrals, geography, and data-release notifications from Similarweb',
  logoUrl: 'https://weavz.io/integrations/similarweb.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.MARKETING],
  auth,
  actions: [
    validateConnection,
    checkCapabilities,
    checkUserUsage,
    metricAction('get_total_visits', 'Get Total Visits', 'Get estimated total desktop and mobile visits for a domain.', 'visits'),
    metricAction('get_page_views', 'Get Page Views', 'Get estimated total desktop and mobile page views for a domain.', 'page-views'),
    metricAction('get_pages_per_visit', 'Get Pages Per Visit', 'Get average page views per visit for a domain.', 'pages-per-visit'),
    metricAction('get_bounce_rate', 'Get Bounce Rate', 'Get bounce rate for a domain.', 'bounce-rate'),
    metricAction('get_average_visit_duration', 'Get Average Visit Duration', 'Get average visit duration in seconds for a domain.', 'average-visit-duration'),
    trafficSources,
    trafficByCountry,
    referrals,
    subscribeWebhook,
    listWebhookSubscriptions,
    unsubscribeWebhook,
    customApiCall,
  ],
  triggers: [
    dataReleaseTrigger('webhook_event_received', 'Webhook Event Received', 'Receive manually configured Similarweb data-release webhook payloads.'),
    dataReleaseTrigger('daily_data_available', 'Daily Data Available', 'Subscribe to Similarweb Daily data-release notifications and receive webhook events.', 'Daily'),
    dataReleaseTrigger('monthly_data_available', 'Monthly Data Available', 'Subscribe to Similarweb Monthly data-release notifications and receive webhook events.', 'Monthly'),
  ],
})
