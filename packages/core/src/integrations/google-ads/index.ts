import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { customAuthProps } from '../auth-helpers'

const BASE_URL = 'https://googleads.googleapis.com/v24'

type GoogleAdsAuth = {
  accessToken?: string
  developerToken?: string
  loginCustomerId?: string
}

function getAuth(auth: unknown): Required<Pick<GoogleAdsAuth, 'accessToken' | 'developerToken'>> & Pick<GoogleAdsAuth, 'loginCustomerId'> {
  const props = customAuthProps<GoogleAdsAuth>(auth, 'Google Ads authentication')
  if (!props.accessToken) throw new Error('OAuth access token is required.')
  if (!props.developerToken) throw new Error('Google Ads developer token is required.')
  return {
    accessToken: props.accessToken,
    developerToken: props.developerToken,
    loginCustomerId: props.loginCustomerId,
  }
}

function normalizeCustomerId(value: string, label = 'Customer ID'): string {
  const normalized = value.replace(/-/g, '').trim()
  if (!/^\d+$/.test(normalized)) throw new Error(`${label} must contain only digits or dashes.`)
  return normalized
}

function normalizeNumericId(value: string, label: string): string {
  const normalized = value.trim()
  if (!/^\d+$/.test(normalized)) throw new Error(`${label} must contain only digits.`)
  return normalized
}

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.floor(parsed), min), max)
}

function requireDate(value: string, label: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${label} must be in YYYY-MM-DD format.`)
  return value
}

async function parseGoogleAdsResponse(response: Response) {
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: response.ok }
  if (!response.ok) {
    throw new Error(`Google Ads API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

async function googleAdsRequest(
  auth: ReturnType<typeof getAuth>,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.accessToken}`,
    'developer-token': auth.developerToken,
    'Content-Type': 'application/json',
  }
  if (auth.loginCustomerId) headers['login-customer-id'] = normalizeCustomerId(auth.loginCustomerId, 'Login Customer ID')
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return parseGoogleAdsResponse(response)
}

function assertSelectOnly(query: string): string {
  const normalized = query.trim()
  if (!/^select\b/i.test(normalized)) throw new Error('Only read-only SELECT GAQL queries are allowed.')
  if (/;.+/.test(normalized)) throw new Error('Only one GAQL SELECT statement is allowed.')
  return normalized.replace(/;$/, '')
}

function whereClause(parts: string[]): string {
  return parts.length ? ` WHERE ${parts.join(' AND ')}` : ''
}

async function googleAdsSearch(
  auth: ReturnType<typeof getAuth>,
  customerId: string,
  query: string,
  pageSize?: number,
  pageToken?: string,
) {
  return googleAdsRequest(auth, `/customers/${normalizeCustomerId(customerId)}/googleAds:search`, 'POST', {
    query: assertSelectOnly(query),
    pageSize: boundedInt(pageSize, 100, 1, 10000),
    ...(pageToken ? { pageToken } : {}),
  })
}

const listAccessibleCustomersAction = createAction({
  name: 'list_accessible_customers',
  displayName: 'List Accessible Customers',
  description: 'List Google Ads customer resource names accessible to the connected token.',
  requireAuth: true,
  props: {},
  async run(context) {
    return googleAdsRequest(getAuth(context.auth), '/customers:listAccessibleCustomers')
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List campaigns for a Google Ads customer with bounded paging.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', description: 'Google Ads customer ID without dashes.', required: true }),
    includeRemoved: Property.Checkbox({ displayName: 'Include Removed', required: false, defaultValue: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { customerId, includeRemoved, pageSize, pageToken } = context.propsValue as unknown as {
      customerId: string
      includeRemoved?: boolean
      pageSize?: number
      pageToken?: string
    }
    const query = [
      'SELECT campaign.id, campaign.name, campaign.status, campaign.primary_status, campaign.advertising_channel_type,',
      'campaign.start_date, campaign.end_date, campaign_budget.amount_micros, campaign.optimization_score',
      'FROM campaign',
      includeRemoved ? '' : 'WHERE campaign.status != REMOVED',
      'ORDER BY campaign.id',
    ].filter(Boolean).join(' ')
    return googleAdsSearch(getAuth(context.auth), customerId, query, pageSize, pageToken)
  },
})

const getCampaignAction = createAction({
  name: 'get_campaign',
  displayName: 'Get Campaign',
  description: 'Get details and common metrics for one campaign.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
  },
  async run(context) {
    const { customerId, campaignId } = context.propsValue as unknown as { customerId: string; campaignId: string }
    return googleAdsSearch(
      getAuth(context.auth),
      customerId,
      `SELECT campaign.id, campaign.name, campaign.status, campaign.primary_status, campaign.start_date, campaign.end_date, campaign.advertising_channel_type, campaign_budget.amount_micros, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE campaign.id = ${normalizeNumericId(campaignId, 'Campaign ID')}`,
      1,
    )
  },
})

const listAdGroupsAction = createAction({
  name: 'list_ad_groups',
  displayName: 'List Ad Groups',
  description: 'List ad groups, optionally filtered to one campaign.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: false }),
    includeRemoved: Property.Checkbox({ displayName: 'Include Removed', required: false, defaultValue: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { customerId, campaignId, includeRemoved, pageSize, pageToken } = context.propsValue as unknown as {
      customerId: string
      campaignId?: string
      includeRemoved?: boolean
      pageSize?: number
      pageToken?: string
    }
    const filters = []
    if (!includeRemoved) filters.push('ad_group.status != REMOVED')
    if (campaignId) filters.push(`campaign.id = ${normalizeNumericId(campaignId, 'Campaign ID')}`)
    const query = `SELECT campaign.id, campaign.name, ad_group.id, ad_group.name, ad_group.status, ad_group.type, ad_group.cpc_bid_micros, metrics.impressions, metrics.clicks, metrics.cost_micros FROM ad_group${whereClause(filters)} ORDER BY ad_group.id`
    return googleAdsSearch(getAuth(context.auth), customerId, query, pageSize, pageToken)
  },
})

const listAdsAction = createAction({
  name: 'list_ads',
  displayName: 'List Ads',
  description: 'List ads and creative summaries, optionally filtered by campaign or ad group.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: false }),
    adGroupId: Property.ShortText({ displayName: 'Ad Group ID', required: false }),
    includeRemoved: Property.Checkbox({ displayName: 'Include Removed', required: false, defaultValue: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { customerId, campaignId, adGroupId, includeRemoved, pageSize, pageToken } = context.propsValue as unknown as {
      customerId: string
      campaignId?: string
      adGroupId?: string
      includeRemoved?: boolean
      pageSize?: number
      pageToken?: string
    }
    const filters = []
    if (!includeRemoved) filters.push('ad_group_ad.status != REMOVED')
    if (campaignId) filters.push(`campaign.id = ${normalizeNumericId(campaignId, 'Campaign ID')}`)
    if (adGroupId) filters.push(`ad_group.id = ${normalizeNumericId(adGroupId, 'Ad Group ID')}`)
    const query = `SELECT campaign.id, campaign.name, ad_group.id, ad_group.name, ad_group_ad.ad.id, ad_group_ad.status, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, metrics.impressions, metrics.clicks, metrics.cost_micros FROM ad_group_ad${whereClause(filters)} ORDER BY ad_group_ad.ad.id`
    return googleAdsSearch(getAuth(context.auth), customerId, query, pageSize, pageToken)
  },
})

const runCampaignReportAction = createAction({
  name: 'run_campaign_report',
  displayName: 'Run Campaign Report',
  description: 'Run a bounded campaign performance report for a date range.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 1000 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { customerId, startDate, endDate, campaignId, pageSize, pageToken } = context.propsValue as unknown as {
      customerId: string
      startDate: string
      endDate: string
      campaignId?: string
      pageSize?: number
      pageToken?: string
    }
    const filters = [
      `segments.date BETWEEN '${requireDate(startDate, 'Start Date')}' AND '${requireDate(endDate, 'End Date')}'`,
    ]
    if (campaignId) filters.push(`campaign.id = ${normalizeNumericId(campaignId, 'Campaign ID')}`)
    const query = `SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.average_cpc, metrics.ctr, metrics.conversions, metrics.conversions_value FROM campaign${whereClause(filters)} ORDER BY segments.date DESC, campaign.id`
    return googleAdsSearch(getAuth(context.auth), customerId, query, pageSize, pageToken)
  },
})

const updateCampaignStatusAction = createAction({
  name: 'update_campaign_status',
  displayName: 'Update Campaign Status',
  description: 'Enable, pause, or remove one campaign by exact ID. Requires explicit confirmation.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
    status: Property.StaticDropdown({
      displayName: 'Status',
      required: true,
      options: {
        options: [
          { label: 'Enabled', value: 'ENABLED' },
          { label: 'Paused', value: 'PAUSED' },
          { label: 'Removed', value: 'REMOVED' },
        ],
      },
    }),
    confirmCampaignId: Property.ShortText({ displayName: 'Confirm Campaign ID', description: 'Must exactly match Campaign ID.', required: true }),
    confirmUpdate: Property.Checkbox({ displayName: 'Confirm Update', description: 'Required because this changes campaign serving state.', required: true }),
  },
  async run(context) {
    const { customerId, campaignId, status, confirmCampaignId, confirmUpdate } = context.propsValue as unknown as {
      customerId: string
      campaignId: string
      status: string
      confirmCampaignId: string
      confirmUpdate?: boolean
    }
    const normalizedCustomerId = normalizeCustomerId(customerId)
    const normalizedCampaignId = normalizeNumericId(campaignId, 'Campaign ID')
    if (confirmCampaignId !== campaignId) throw new Error('Confirm Campaign ID must exactly match Campaign ID.')
    if (confirmUpdate !== true) throw new Error('Set Confirm Update to continue.')
    return googleAdsRequest(getAuth(context.auth), `/customers/${normalizedCustomerId}/campaigns:mutate`, 'POST', {
      operations: [{
        update: {
          resourceName: `customers/${normalizedCustomerId}/campaigns/${normalizedCampaignId}`,
          status,
        },
        updateMask: 'status',
      }],
    })
  },
})

const searchAction = createAction({
  name: 'search',
  displayName: 'Search GAQL',
  description: 'Run one read-only GAQL SELECT query with bounded paging.',
  requireAuth: true,
  props: {
    customerId: Property.ShortText({ displayName: 'Customer ID', required: true }),
    query: Property.LongText({ displayName: 'GAQL Query', description: 'SELECT queries only. Mutating statements are rejected.', required: true }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { customerId, query, pageSize, pageToken } = context.propsValue as unknown as {
      customerId: string
      query: string
      pageSize?: number
      pageToken?: string
    }
    return googleAdsSearch(getAuth(context.auth), customerId, query, pageSize, pageToken)
  },
})

export const googleAds = createPiece({
  displayName: 'Google Ads',
  description: 'Google Ads campaign, ad group, ad, and performance reporting tools',
  logoUrl: 'https://weavz.io/integrations/google-ads.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.CustomAuth({
    displayName: 'Google Ads API Credentials',
    description: 'Use a Google Ads OAuth access token plus the developer token assigned to your manager account.',
    required: true,
    props: {
      accessToken: PieceAuth.SecretText({ displayName: 'OAuth Access Token', description: 'OAuth access token with Google Ads API access.', required: true }),
      developerToken: PieceAuth.SecretText({ displayName: 'Developer Token', description: 'Google Ads API developer token.', required: true }),
      loginCustomerId: Property.ShortText({ displayName: 'Login Customer ID', description: 'Optional manager account ID without dashes, required for manager-account access.', required: false }),
    },
  }),
  actions: [
    listAccessibleCustomersAction,
    listCampaignsAction,
    getCampaignAction,
    listAdGroupsAction,
    listAdsAction,
    runCampaignReportAction,
    updateCampaignStatusAction,
    searchAction,
  ],
  triggers: [],
})
