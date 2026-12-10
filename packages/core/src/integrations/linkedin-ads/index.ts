import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { oauthAccessToken } from '../auth-helpers'

const BASE_URL = 'https://api.linkedin.com/rest'
const LINKEDIN_VERSION = '202606'

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.floor(parsed), min), max)
}

function accessToken(auth: unknown): string {
  return oauthAccessToken(auth, 'LinkedIn Ads OAuth access token')
}

function sponsoredAccountId(value: string): string {
  return value.replace(/^urn:li:sponsoredAccount:/, '').trim()
}

function listParam(values: string[]): string {
  return `List(${values.filter(Boolean).join(',')})`
}

function dateRangeParam(startDate: string, endDate?: string): string {
  const [startYear, startMonth, startDay] = startDate.split('-')
  if (!startYear || !startMonth || !startDay) throw new Error('Start Date must be in YYYY-MM-DD format.')
  if (!endDate) return `(start:(year:${startYear},month:${Number(startMonth)},day:${Number(startDay)}))`
  const [endYear, endMonth, endDay] = endDate.split('-')
  if (!endYear || !endMonth || !endDay) throw new Error('End Date must be in YYYY-MM-DD format.')
  return `(start:(year:${startYear},month:${Number(startMonth)},day:${Number(startDay)}),end:(year:${endYear},month:${Number(endMonth)},day:${Number(endDay)}))`
}

async function linkedinAdsRequest(
  auth: unknown,
  path: string,
  method = 'GET',
  body?: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken(auth)}`,
      'Content-Type': 'application/json',
      'LinkedIn-Version': LINKEDIN_VERSION,
      'X-Restli-Protocol-Version': '2.0.0',
      ...(extraHeaders || {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  const data = text ? JSON.parse(text) : { success: response.ok }
  if (!response.ok) {
    throw new Error(`LinkedIn Ads API error (${response.status}): ${text || response.statusText}`)
  }
  return data
}

const listAdAccountsAction = createAction({
  name: 'list_ad_accounts',
  displayName: 'List Ad Accounts',
  description: 'List advertising accounts accessible to the authenticated user.',
  requireAuth: true,
  props: {
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
    start: Property.Number({ displayName: 'Start', description: 'Pagination start index.', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { count, start } = context.propsValue as unknown as { count?: number; start?: number }
    const params = new URLSearchParams()
    params.set('q', 'search')
    params.set('count', String(boundedInt(count, 100, 1, 1000)))
    params.set('start', String(boundedInt(start, 0, 0, 1000000)))
    return linkedinAdsRequest(context.auth, `/adAccounts?${params}`)
  },
})

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List campaigns for an ad account.',
  requireAuth: true,
  props: {
    adAccountId: Property.ShortText({ displayName: 'Ad Account ID', description: 'Numeric ad account ID or sponsoredAccount URN.', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
    start: Property.Number({ displayName: 'Start', description: 'Pagination start index.', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { adAccountId, count, start } = context.propsValue as unknown as { adAccountId: string; count?: number; start?: number }
    const params = new URLSearchParams()
    params.set('q', 'search')
    params.set('search.account.values[0]', `urn:li:sponsoredAccount:${sponsoredAccountId(adAccountId)}`)
    params.set('count', String(boundedInt(count, 100, 1, 1000)))
    params.set('start', String(boundedInt(start, 0, 0, 1000000)))
    return linkedinAdsRequest(context.auth, `/adCampaigns?${params}`)
  },
})

const getCampaignAction = createAction({
  name: 'get_campaign',
  displayName: 'Get Campaign',
  description: 'Get details of a specific campaign.',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', description: 'Numeric campaign ID or sponsoredCampaign URN.', required: true }),
  },
  async run(context) {
    const { campaignId } = context.propsValue as unknown as { campaignId: string }
    const id = campaignId.replace(/^urn:li:sponsoredCampaign:/, '')
    return linkedinAdsRequest(context.auth, `/adCampaigns/${encodeURIComponent(id)}`)
  },
})

const getAdAnalyticsAction = createAction({
  name: 'get_ad_analytics',
  displayName: 'Get Ad Analytics',
  description: 'Retrieve LinkedIn ad analytics for accounts, campaigns, campaign groups, or creatives.',
  requireAuth: true,
  props: {
    facet: Property.StaticDropdown({
      displayName: 'Facet',
      required: false,
      defaultValue: 'accounts',
      options: {
        options: [
          { label: 'Accounts', value: 'accounts' },
          { label: 'Campaigns', value: 'campaigns' },
          { label: 'Campaign Groups', value: 'campaignGroups' },
          { label: 'Creatives', value: 'creatives' },
        ],
      },
    }),
    urns: Property.Array({ displayName: 'Facet URNs', description: 'URNs matching the selected facet.', required: false }),
    accounts: Property.ShortText({ displayName: 'Account URN', description: 'Legacy single account URN. Used when Facet URNs is empty.', required: false }),
    dateRangeStart: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    dateRangeEnd: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: false }),
    timeGranularity: Property.StaticDropdown({
      displayName: 'Time Granularity',
      required: false,
      defaultValue: 'DAILY',
      options: {
        options: [
          { label: 'Daily', value: 'DAILY' },
          { label: 'Monthly', value: 'MONTHLY' },
          { label: 'All', value: 'ALL' },
        ],
      },
    }),
    pivot: Property.StaticDropdown({
      displayName: 'Pivot',
      required: false,
      defaultValue: 'CAMPAIGN',
      options: {
        options: [
          { label: 'Account', value: 'ACCOUNT' },
          { label: 'Campaign', value: 'CAMPAIGN' },
          { label: 'Creative', value: 'CREATIVE' },
          { label: 'Campaign Group', value: 'CAMPAIGN_GROUP' },
        ],
      },
    }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated metrics. Up to 20 fields.', required: false }),
  },
  async run(context) {
    const props = context.propsValue as unknown as {
      facet?: string
      urns?: string[]
      accounts?: string
      dateRangeStart: string
      dateRangeEnd?: string
      timeGranularity?: string
      pivot?: string
      fields?: string
    }
    const selectedUrns = props.urns?.length ? props.urns : props.accounts ? [props.accounts] : []
    if (!selectedUrns.length) throw new Error('Provide at least one Facet URN or Account URN.')
    const params = new URLSearchParams()
    params.set('q', 'analytics')
    params.set('pivot', props.pivot ?? 'CAMPAIGN')
    params.set('timeGranularity', props.timeGranularity ?? 'DAILY')
    params.set('dateRange', dateRangeParam(props.dateRangeStart, props.dateRangeEnd))
    params.set(props.facet ?? 'accounts', listParam(selectedUrns))
    params.set('fields', props.fields || 'impressions,clicks,costInLocalCurrency,dateRange,pivotValues')
    return linkedinAdsRequest(context.auth, `/adAnalytics?${params}`)
  },
})

const listCampaignGroupsAction = createAction({
  name: 'list_campaign_groups',
  displayName: 'List Campaign Groups',
  description: 'List campaign groups for an ad account.',
  requireAuth: true,
  props: {
    adAccountId: Property.ShortText({ displayName: 'Ad Account ID', description: 'Numeric ad account ID or sponsoredAccount URN.', required: true }),
    count: Property.Number({ displayName: 'Count', required: false, defaultValue: 100 }),
    start: Property.Number({ displayName: 'Start', required: false, defaultValue: 0 }),
  },
  async run(context) {
    const { adAccountId, count, start } = context.propsValue as unknown as { adAccountId: string; count?: number; start?: number }
    const params = new URLSearchParams()
    params.set('q', 'search')
    params.set('search.account.values[0]', `urn:li:sponsoredAccount:${sponsoredAccountId(adAccountId)}`)
    params.set('count', String(boundedInt(count, 100, 1, 1000)))
    params.set('start', String(boundedInt(start, 0, 0, 1000000)))
    return linkedinAdsRequest(context.auth, `/adCampaignGroups?${params}`)
  },
})

const listCreativesAction = createAction({
  name: 'list_creatives',
  displayName: 'List Creatives',
  description: 'Search creatives under one ad account by campaigns, creative IDs, or intended status.',
  requireAuth: true,
  props: {
    adAccountId: Property.ShortText({ displayName: 'Ad Account ID', description: 'Numeric ad account ID or sponsoredAccount URN.', required: true }),
    campaignUrns: Property.Array({ displayName: 'Campaign URNs', required: false }),
    creativeUrns: Property.Array({ displayName: 'Creative URNs', required: false }),
    intendedStatuses: Property.Array({ displayName: 'Intended Statuses', description: 'Values such as ACTIVE, PAUSED, DRAFT, ARCHIVED.', required: false }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
    pageToken: Property.ShortText({ displayName: 'Page Token', required: false }),
  },
  async run(context) {
    const { adAccountId, campaignUrns, creativeUrns, intendedStatuses, pageSize, pageToken } = context.propsValue as unknown as {
      adAccountId: string
      campaignUrns?: string[]
      creativeUrns?: string[]
      intendedStatuses?: string[]
      pageSize?: number
      pageToken?: string
    }
    const params = new URLSearchParams()
    params.set('q', 'criteria')
    params.set('sortOrder', 'ASCENDING')
    params.set('pageSize', String(boundedInt(pageSize, 100, 1, 100)))
    if (campaignUrns?.length) params.set('campaigns', listParam(campaignUrns))
    if (creativeUrns?.length) params.set('creatives', listParam(creativeUrns))
    if (intendedStatuses?.length) params.set('intendedStatuses', listParam(intendedStatuses))
    if (pageToken) params.set('pageToken', pageToken)
    return linkedinAdsRequest(
      context.auth,
      `/adAccounts/${encodeURIComponent(sponsoredAccountId(adAccountId))}/creatives?${params}`,
      'GET',
      undefined,
      { 'X-RestLi-Method': 'FINDER' },
    )
  },
})

const getCreativeAction = createAction({
  name: 'get_creative',
  displayName: 'Get Creative',
  description: 'Get one LinkedIn Ads creative by URN.',
  requireAuth: true,
  props: {
    adAccountId: Property.ShortText({ displayName: 'Ad Account ID', required: true }),
    creativeUrn: Property.ShortText({ displayName: 'Creative URN', required: true }),
  },
  async run(context) {
    const { adAccountId, creativeUrn } = context.propsValue as unknown as { adAccountId: string; creativeUrn: string }
    return linkedinAdsRequest(context.auth, `/adAccounts/${encodeURIComponent(sponsoredAccountId(adAccountId))}/creatives/${encodeURIComponent(creativeUrn)}`)
  },
})

export const linkedinAds = createPiece({
  displayName: 'LinkedIn Ads',
  description: 'LinkedIn advertising campaign, creative, account, and reporting tools',
  logoUrl: 'https://weavz.io/integrations/linkedin-ads.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.OAuth2({
    displayName: 'LinkedIn Ads Account',
    description: 'Connect a LinkedIn account approved for Marketing Advertising API and reporting access.',
    required: true,
    authUrl: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken',
    scope: ['r_ads', 'r_ads_reporting'],
  }),
  actions: [
    listAdAccountsAction,
    listCampaignsAction,
    getCampaignAction,
    getAdAnalyticsAction,
    listCampaignGroupsAction,
    listCreativesAction,
    getCreativeAction,
  ],
  triggers: [],
})
