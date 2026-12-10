import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://graph.facebook.com/v19.0'

async function fbAdsRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const url = `${BASE_URL}${path}`
  const options: RequestInit = {
    method,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
  }
  if (body && method !== 'GET') {
    options.body = JSON.stringify(body)
  }
  const response = await fetch(url, options)
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Facebook Ads API error (${response.status}): ${error}`)
  }
  return response.json()
}

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List campaigns for an ad account',
  requireAuth: true,
  props: {
    adAccountId: Property.ShortText({ displayName: 'Ad Account ID', description: 'The ad account ID (e.g., act_123456)', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields to return (e.g., name,status,objective)', required: false }),
  },
  async run(context) {
    const { adAccountId, limit, fields } = context.propsValue as unknown as { adAccountId: string; limit?: number; fields?: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    if (fields) params.set('fields', fields)
    else params.set('fields', 'id,name,status,objective,daily_budget,lifetime_budget,created_time,updated_time')
    return fbAdsRequest(context.auth as unknown as string, `/${adAccountId}/campaigns?${params}`)
  },
})

const getCampaignAction = createAction({
  name: 'get_campaign',
  displayName: 'Get Campaign',
  description: 'Get details of a specific campaign',
  requireAuth: true,
  props: {
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: true }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields to return', required: false }),
  },
  async run(context) {
    const { campaignId, fields } = context.propsValue as unknown as { campaignId: string; fields?: string }
    const params = new URLSearchParams()
    if (fields) params.set('fields', fields)
    else params.set('fields', 'id,name,status,objective,daily_budget,lifetime_budget,spend_cap,created_time,updated_time')
    return fbAdsRequest(context.auth as unknown as string, `/${campaignId}?${params}`)
  },
})

const listAdsetsAction = createAction({
  name: 'list_adsets',
  displayName: 'List Ad Sets',
  description: 'List ad sets for an ad account',
  requireAuth: true,
  props: {
    adAccountId: Property.ShortText({ displayName: 'Ad Account ID', description: 'The ad account ID (e.g., act_123456)', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields to return', required: false }),
  },
  async run(context) {
    const { adAccountId, limit, fields } = context.propsValue as unknown as { adAccountId: string; limit?: number; fields?: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    if (fields) params.set('fields', fields)
    else params.set('fields', 'id,name,status,campaign_id,daily_budget,lifetime_budget,targeting,created_time')
    return fbAdsRequest(context.auth as unknown as string, `/${adAccountId}/adsets?${params}`)
  },
})

const getAdInsightsAction = createAction({
  name: 'get_ad_insights',
  displayName: 'Get Ad Insights',
  description: 'Retrieve performance insights for an ad account, campaign, ad set, or ad',
  requireAuth: true,
  props: {
    objectId: Property.ShortText({ displayName: 'Object ID', description: 'Ad account, campaign, ad set, or ad ID', required: true }),
    datePreset: Property.StaticDropdown({
      displayName: 'Date Preset',
      required: false,
      defaultValue: 'last_30d',
      options: {
        options: [
          { label: 'Today', value: 'today' },
          { label: 'Yesterday', value: 'yesterday' },
          { label: 'Last 7 Days', value: 'last_7d' },
          { label: 'Last 14 Days', value: 'last_14d' },
          { label: 'Last 30 Days', value: 'last_30d' },
          { label: 'Last 90 Days', value: 'last_90d' },
          { label: 'This Month', value: 'this_month' },
          { label: 'Last Month', value: 'last_month' },
        ],
      },
    }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated metrics (e.g., impressions,clicks,spend,cpc)', required: false }),
    level: Property.StaticDropdown({
      displayName: 'Level',
      required: false,
      options: {
        options: [
          { label: 'Account', value: 'account' },
          { label: 'Campaign', value: 'campaign' },
          { label: 'Ad Set', value: 'adset' },
          { label: 'Ad', value: 'ad' },
        ],
      },
    }),
  },
  async run(context) {
    const { objectId, datePreset, fields, level } = context.propsValue as unknown as {
      objectId: string; datePreset?: string; fields?: string; level?: string
    }
    const params = new URLSearchParams()
    if (datePreset) params.set('date_preset', datePreset)
    if (level) params.set('level', level)
    if (fields) params.set('fields', fields)
    else params.set('fields', 'impressions,clicks,spend,cpc,cpm,ctr,reach,actions,cost_per_action_type')
    return fbAdsRequest(context.auth as unknown as string, `/${objectId}/insights?${params}`)
  },
})

const listAdsAction = createAction({
  name: 'list_ads',
  displayName: 'List Ads',
  description: 'List ads for an ad account',
  requireAuth: true,
  props: {
    adAccountId: Property.ShortText({ displayName: 'Ad Account ID', description: 'The ad account ID (e.g., act_123456)', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 25 }),
    fields: Property.ShortText({ displayName: 'Fields', description: 'Comma-separated fields to return', required: false }),
  },
  async run(context) {
    const { adAccountId, limit, fields } = context.propsValue as unknown as { adAccountId: string; limit?: number; fields?: string }
    const params = new URLSearchParams()
    params.set('limit', String(limit ?? 25))
    if (fields) params.set('fields', fields)
    else params.set('fields', 'id,name,status,adset_id,campaign_id,creative,created_time')
    return fbAdsRequest(context.auth as unknown as string, `/${adAccountId}/ads?${params}`)
  },
})

export const facebookAds = createPiece({
  displayName: 'Facebook Ads',
  description: 'Meta Facebook advertising platform for campaign management and analytics',
  logoUrl: 'https://cdn.activepieces.com/pieces/facebook-ads.png',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'Your Facebook Marketing API access token',
    required: true,
  }),
  actions: [listCampaignsAction, getCampaignAction, listAdsetsAction, getAdInsightsAction, listAdsAction],
  triggers: [],
})
