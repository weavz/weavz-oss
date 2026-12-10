import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const DATA_URL = 'https://analyticsdata.googleapis.com/v1beta'
const ADMIN_URL = 'https://analyticsadmin.googleapis.com/v1beta'

function token(auth: unknown): string {
  return oauthAccessToken(auth, 'Google Analytics OAuth access token')
}

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.floor(parsed), min), max)
}

function parseObject(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throw new Error(`${label} must be a JSON object.`)
}

function names(values: unknown): Array<{ name: string }> {
  if (!Array.isArray(values)) return []
  return values.map(value => ({ name: String(value) })).filter(item => item.name.trim())
}

async function parseGoogleAnalyticsResponse(response: Response) {
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: response.ok }
  if (!response.ok) {
    throw new Error(`Google Analytics API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

async function googleAnalyticsRequest(
  accessToken: string,
  baseUrl: string,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return parseGoogleAnalyticsResponse(response)
}

const runReportAction = createAction({
  name: 'run_report',
  displayName: 'Run Report',
  description: 'Run a bounded Google Analytics 4 Data API report.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', description: 'GA4 property ID, for example 123456789.', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD or a supported relative value such as 30daysAgo.', required: true, defaultValue: '30daysAgo' }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD or a supported relative value such as today.', required: true, defaultValue: 'today' }),
    dimensions: Property.Array({ displayName: 'Dimensions', description: 'Dimension names such as date, country, eventName, pagePath.', required: false }),
    metrics: Property.Array({ displayName: 'Metrics', description: 'Metric names such as activeUsers, sessions, eventCount, conversions.', required: true }),
    dimensionFilter: Property.Json({ displayName: 'Dimension Filter', description: 'Optional Data API FilterExpression JSON.', required: false }),
    metricFilter: Property.Json({ displayName: 'Metric Filter', description: 'Optional Data API FilterExpression JSON.', required: false }),
    orderBys: Property.Json({ displayName: 'Order Bys', description: 'Optional Data API orderBys JSON array.', required: false }),
    offset: Property.Number({ displayName: 'Offset', required: false }),
    limit: Property.Number({ displayName: 'Row Limit', required: false, defaultValue: 1000 }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      propertyId: string
      startDate: string
      endDate: string
      dimensions?: string[]
      metrics: string[]
      dimensionFilter?: Record<string, unknown>
      metricFilter?: Record<string, unknown>
      orderBys?: unknown
      offset?: number
      limit?: number
    }
    const orderBys = props.orderBys === undefined || props.orderBys === null || props.orderBys === '' ? undefined : props.orderBys
    if (orderBys !== undefined && !Array.isArray(orderBys)) throw new Error('Order Bys must be a JSON array.')
    return googleAnalyticsRequest(
      token(context.auth),
      DATA_URL,
      `/properties/${encodeURIComponent(props.propertyId)}:runReport`,
      'POST',
      {
        dateRanges: [{ startDate: props.startDate, endDate: props.endDate }],
        dimensions: names(props.dimensions),
        metrics: names(props.metrics),
        ...(props.dimensionFilter ? { dimensionFilter: parseObject(props.dimensionFilter, 'Dimension Filter') } : {}),
        ...(props.metricFilter ? { metricFilter: parseObject(props.metricFilter, 'Metric Filter') } : {}),
        ...(orderBys ? { orderBys } : {}),
        ...(props.offset !== undefined ? { offset: String(Math.max(Number(props.offset), 0)) } : {}),
        limit: String(boundedInt(props.limit, 1000, 1, 10000)),
      },
    )
  },
})

const runRealtimeReportAction = createAction({
  name: 'run_realtime_report',
  displayName: 'Run Realtime Report',
  description: 'Run a GA4 realtime report for activity from the last 30 minutes, or up to 60 minutes for GA360 properties.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: true }),
    dimensions: Property.Array({ displayName: 'Dimensions', description: 'Realtime-compatible dimensions such as city, country, eventName.', required: false }),
    metrics: Property.Array({ displayName: 'Metrics', description: 'Realtime-compatible metrics such as activeUsers, eventCount.', required: true }),
    limit: Property.Number({ displayName: 'Row Limit', required: false, defaultValue: 1000 }),
  },
  async run(context) {
    const { propertyId, dimensions, metrics, limit } = context.propsValue as unknown as {
      propertyId: string
      dimensions?: string[]
      metrics: string[]
      limit?: number
    }
    return googleAnalyticsRequest(token(context.auth), DATA_URL, `/properties/${encodeURIComponent(propertyId)}:runRealtimeReport`, 'POST', {
      dimensions: names(dimensions),
      metrics: names(metrics),
      limit: String(boundedInt(limit, 1000, 1, 10000)),
    })
  },
})

const getMetadataAction = createAction({
  name: 'get_metadata',
  displayName: 'Get Metadata',
  description: 'Get dimensions and metrics available for a GA4 property.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', description: 'GA4 property ID.', required: true }),
  },
  async run(context) {
    const { propertyId } = context.propsValue as unknown as { propertyId: string }
    return googleAnalyticsRequest(token(context.auth), DATA_URL, `/properties/${encodeURIComponent(propertyId)}/metadata`)
  },
})

const checkCompatibilityAction = createAction({
  name: 'check_compatibility',
  displayName: 'Check Compatibility',
  description: 'Check whether requested dimensions and metrics can be used together in a GA4 report.',
  requireAuth: true,
  props: {
    propertyId: Property.ShortText({ displayName: 'Property ID', required: true }),
    dimensions: Property.Array({ displayName: 'Dimensions', required: false }),
    metrics: Property.Array({ displayName: 'Metrics', required: false }),
  },
  async run(context) {
    const { propertyId, dimensions, metrics } = context.propsValue as unknown as {
      propertyId: string
      dimensions?: string[]
      metrics?: string[]
    }
    return googleAnalyticsRequest(token(context.auth), DATA_URL, `/properties/${encodeURIComponent(propertyId)}:checkCompatibility`, 'POST', {
      dimensions: names(dimensions),
      metrics: names(metrics),
    })
  },
})

const listAccountSummariesAction = createAction({
  name: 'list_account_summaries',
  displayName: 'List Account Summaries',
  description: 'List accessible Google Analytics accounts and property summaries.',
  requireAuth: true,
  props: {
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { pageSize, pageToken } = context.propsValue as unknown as { pageSize?: number; pageToken?: string }
    const params = new URLSearchParams()
    params.set('pageSize', String(boundedInt(pageSize, 50, 1, 200)))
    if (pageToken) params.set('pageToken', pageToken)
    return googleAnalyticsRequest(token(context.auth), ADMIN_URL, `/accountSummaries?${params}`)
  },
})

const listPropertiesAction = createAction({
  name: 'list_properties',
  displayName: 'List Properties',
  description: 'List GA4 properties under one Google Analytics account.',
  requireAuth: true,
  props: {
    accountId: Property.ShortText({ displayName: 'Account ID', description: 'Numeric Analytics account ID.', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 50 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { accountId, pageSize, pageToken } = context.propsValue as unknown as {
      accountId: string
      pageSize?: number
      pageToken?: string
    }
    const params = new URLSearchParams()
    params.set('filter', `parent:accounts/${accountId}`)
    params.set('pageSize', String(boundedInt(pageSize, 50, 1, 200)))
    if (pageToken) params.set('pageToken', pageToken)
    return googleAnalyticsRequest(token(context.auth), ADMIN_URL, `/properties?${params}`)
  },
})

export const googleAnalytics = createPiece({
  displayName: 'Google Analytics',
  description: 'Google Analytics 4 reporting, realtime metrics, metadata, and property discovery',
  logoUrl: 'https://weavz.io/integrations/google-analytics.svg',
  authors: [],
  categories: [PieceCategory.BUSINESS_INTELLIGENCE, PieceCategory.MARKETING],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Analytics Account',
    description: 'Connect a Google account with access to GA4 reports and Admin API property metadata.',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: ['https://www.googleapis.com/auth/analytics.readonly'],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    runReportAction,
    runRealtimeReportAction,
    getMetadataAction,
    checkCompatibilityAction,
    listAccountSummariesAction,
    listPropertiesAction,
  ],
  triggers: [],
})
