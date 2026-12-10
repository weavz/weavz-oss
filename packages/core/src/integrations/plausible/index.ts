import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthPropsWithLegacySecret } from '../auth-helpers'

type PlausibleAuth = {
  statsApiKey: string
  sitesApiKey?: string
  apiHost?: string
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

function plausibleHost(auth: PlausibleAuth): string {
  return trimTrailingSlash(auth.apiHost || 'https://plausible.io')
}

function getAuth(auth: unknown): PlausibleAuth {
  return customAuthPropsWithLegacySecret<PlausibleAuth>(
    auth,
    statsApiKey => ({ statsApiKey }),
    'Plausible authentication',
  )
}

function parseObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object`)
}

function parseArray(value: unknown, label: string): unknown[] | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (Array.isArray(value)) return value
  throw new Error(`${label} must be a JSON array`)
}

async function parseResponse(response: Response) {
  const text = await response.text()
  const data = text ? JSON.parse(text) : { accepted: response.ok }
  if (!response.ok) {
    throw new Error(`Plausible API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

async function plausibleBearerRequest(auth: PlausibleAuth, path: string, apiKey: string, init?: RequestInit) {
  const response = await fetch(`${plausibleHost(auth)}${path}`, {
    ...init,
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  })
  return parseResponse(response)
}

const runStatsQueryAction = createAction({
  name: 'run_stats_query',
  displayName: 'Run Stats Query',
  description: 'Run a bounded Plausible Stats API query',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', description: 'Domain of the site in Plausible', required: true }),
    dateRange: Property.ShortText({ displayName: 'Date Range', description: 'Examples: 7d, 30d, month, year, or a JSON date array', required: true, defaultValue: '7d' }),
    metrics: Property.Array({ displayName: 'Metrics', description: 'Examples: visitors, visits, pageviews, bounce_rate', required: true }),
    dimensions: Property.Array({ displayName: 'Dimensions', required: false }),
    filters: Property.Json({ displayName: 'Filters', description: 'Stats API filters array', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as unknown as {
      siteId: string
      dateRange: string
      metrics: string[]
      dimensions?: string[]
      filters?: unknown[]
      limit?: number
      offset?: number
    }
    const limit = Math.min(Math.max(Number(props.limit ?? 100), 1), 1000)
    return plausibleBearerRequest(auth, '/api/v2/query', auth.statsApiKey, {
      method: 'POST',
      body: JSON.stringify({
        site_id: props.siteId,
        date_range: props.dateRange,
        metrics: props.metrics,
        ...(props.dimensions?.length && { dimensions: props.dimensions }),
        ...(props.filters && { filters: parseArray(props.filters, 'Filters') }),
        pagination: {
          limit,
          ...(props.offset !== undefined && { offset: Math.max(Number(props.offset), 0) }),
        },
      }),
    })
  },
})

const getTopPagesAction = createAction({
  name: 'get_top_pages',
  displayName: 'Get Top Pages',
  description: 'List top pages for a Plausible site over a date range',
  requireAuth: true,
  props: {
    siteId: Property.ShortText({ displayName: 'Site ID', required: true }),
    dateRange: Property.ShortText({ displayName: 'Date Range', required: true, defaultValue: '7d' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const { siteId, dateRange, limit } = context.propsValue as unknown as {
      siteId: string
      dateRange: string
      limit?: number
    }
    return plausibleBearerRequest(auth, '/api/v2/query', auth.statsApiKey, {
      method: 'POST',
      body: JSON.stringify({
        site_id: siteId,
        date_range: dateRange,
        metrics: ['visitors', 'visits', 'pageviews'],
        dimensions: ['event:page'],
        pagination: { limit: Math.min(Math.max(Number(limit ?? 25), 1), 100) },
      }),
    })
  },
})

const listSitesAction = createAction({
  name: 'list_sites',
  displayName: 'List Sites',
  description: 'List Plausible sites accessible to a Sites API key',
  requireAuth: true,
  props: {
    teamId: Property.ShortText({ displayName: 'Team ID', required: false }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const apiKey = auth.sitesApiKey || auth.statsApiKey
    const props = context.propsValue as unknown as {
      teamId?: string
      limit?: number
      after?: string
      before?: string
    }
    const params = new URLSearchParams()
    params.set('limit', String(Math.min(Math.max(Number(props.limit ?? 100), 1), 100)))
    if (props.teamId) params.set('team_id', props.teamId)
    if (props.after) params.set('after', props.after)
    if (props.before) params.set('before', props.before)
    return plausibleBearerRequest(auth, `/api/v1/sites?${params}`, apiKey)
  },
})

const listTeamsAction = createAction({
  name: 'list_teams',
  displayName: 'List Teams',
  description: 'List Plausible teams accessible to a Sites API key',
  requireAuth: true,
  props: {
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 100 }),
    after: Property.ShortText({ displayName: 'After Cursor', required: false }),
    before: Property.ShortText({ displayName: 'Before Cursor', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const apiKey = auth.sitesApiKey || auth.statsApiKey
    const props = context.propsValue as unknown as { limit?: number; after?: string; before?: string }
    const params = new URLSearchParams()
    params.set('limit', String(Math.min(Math.max(Number(props.limit ?? 100), 1), 100)))
    if (props.after) params.set('after', props.after)
    if (props.before) params.set('before', props.before)
    return plausibleBearerRequest(auth, `/api/v1/sites/teams?${params}`, apiKey)
  },
})

const trackEventAction = createAction({
  name: 'track_event',
  displayName: 'Track Event',
  description: 'Record a pageview or custom event in Plausible',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', required: true }),
    name: Property.ShortText({ displayName: 'Event Name', required: true, defaultValue: 'pageview' }),
    url: Property.ShortText({ displayName: 'URL', required: true }),
    userAgent: Property.ShortText({ displayName: 'User Agent', description: 'Required by Plausible for visitor counting', required: true }),
    referrer: Property.ShortText({ displayName: 'Referrer', required: false }),
    xForwardedFor: Property.ShortText({ displayName: 'Visitor IP', description: 'Optional X-Forwarded-For value when sending server-side events', required: false }),
    props: Property.Json({ displayName: 'Event Properties', description: 'Up to 30 custom properties', required: false }),
    revenue: Property.Json({ displayName: 'Revenue', description: 'Optional revenue object with currency and amount', required: false }),
  },
  async run(context) {
    const auth = getAuth(context.auth)
    const props = context.propsValue as unknown as {
      domain: string
      name: string
      url: string
      userAgent: string
      referrer?: string
      xForwardedFor?: string
      props?: Record<string, unknown>
      revenue?: Record<string, unknown>
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': props.userAgent,
    }
    if (props.xForwardedFor) headers['X-Forwarded-For'] = props.xForwardedFor
    const response = await fetch(`${plausibleHost(auth)}/api/event`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        domain: props.domain,
        name: props.name,
        url: props.url,
        ...(props.referrer && { referrer: props.referrer }),
        ...(props.props && { props: parseObject(props.props, 'Event Properties') }),
        ...(props.revenue && { revenue: parseObject(props.revenue, 'Revenue') }),
      }),
    })
    return parseResponse(response)
  },
})

export const plausible = createPiece({
  displayName: 'Plausible',
  description: 'Privacy-friendly web analytics for stats queries, sites, teams, and server-side events',
  logoUrl: 'https://weavz.io/integrations/plausible.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE],
  auth: PieceAuth.CustomAuth({
    displayName: 'Authentication',
    description: 'Use a Stats API key for analytics queries and optionally a Sites API key for site/team listing.',
    required: true,
    props: {
      statsApiKey: PieceAuth.SecretText({ displayName: 'Stats API Key', required: true }),
      sitesApiKey: PieceAuth.SecretText({ displayName: 'Sites API Key', description: 'Optional; required by Plausible for Sites API endpoints when separate from Stats API keys', required: false }),
      apiHost: Property.ShortText({ displayName: 'API Host', required: false, defaultValue: 'https://plausible.io' }),
    },
  }),
  actions: [runStatsQueryAction, getTopPagesAction, listSitesAction, listTeamsAction, trackEventAction],
  triggers: [],
})
