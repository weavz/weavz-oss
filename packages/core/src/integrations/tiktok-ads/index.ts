import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'
import { secretTextValue } from '../auth-helpers'

const BASE_URL = 'https://business-api.tiktok.com/open_api/v1.3'

function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(Math.floor(parsed), min), max)
}

function addQuery(params: URLSearchParams, key: string, value: unknown) {
  if (value === undefined || value === null || value === '') return
  params.set(key, typeof value === 'string' ? value : JSON.stringify(value))
}

async function tiktokAdsRequest(accessToken: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  let requestPath = path
  const options: RequestInit = {
    method,
    headers: {
      'Access-Token': accessToken,
      'Content-Type': 'application/json',
    },
  }
  if (method === 'GET' && body) {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(body)) addQuery(params, key, value)
    const separator = requestPath.includes('?') ? '&' : '?'
    requestPath = `${requestPath}${separator}${params}`
  } else if (body) {
    options.body = JSON.stringify(body)
  }
  const response = await fetch(`${BASE_URL}${requestPath}`, options)
  const text = await response.text()
  const data = text ? JSON.parse(text) as { code?: number; message?: string; data?: unknown } : { code: response.ok ? 0 : response.status, message: response.statusText }
  if (!response.ok) {
    throw new Error(`TikTok Ads API error (${response.status}): ${text || response.statusText}`)
  }
  if (data.code !== 0) {
    throw new Error(`TikTok Ads API error (code ${data.code}): ${data.message || 'Unknown error'}`)
  }
  return data
}

const listCampaignsAction = createAction({
  name: 'list_campaigns',
  displayName: 'List Campaigns',
  description: 'List advertising campaigns for an advertiser with bounded paging.',
  requireAuth: true,
  props: {
    advertiserId: Property.ShortText({ displayName: 'Advertiser ID', description: 'TikTok advertiser account ID.', required: true }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { advertiserId, page, pageSize } = context.propsValue as unknown as {
      advertiserId: string
      page?: number
      pageSize?: number
    }
    return tiktokAdsRequest(secretTextValue(context.auth, 'TikTok Ads access token'), '/campaign/get/', 'GET', {
      advertiser_id: advertiserId,
      page: boundedInt(page, 1, 1, 1000),
      page_size: boundedInt(pageSize, 20, 1, 1000),
    })
  },
})

const getCampaignAction = createAction({
  name: 'get_campaign',
  displayName: 'Get Campaign',
  description: 'Get details for specific campaigns by ID.',
  requireAuth: true,
  props: {
    advertiserId: Property.ShortText({ displayName: 'Advertiser ID', required: true }),
    campaignIds: Property.Array({ displayName: 'Campaign IDs', description: 'Campaign IDs to retrieve.', required: true }),
  },
  async run(context) {
    const { advertiserId, campaignIds } = context.propsValue as unknown as {
      advertiserId: string
      campaignIds: string[]
    }
    return tiktokAdsRequest(secretTextValue(context.auth, 'TikTok Ads access token'), '/campaign/get/', 'GET', {
      advertiser_id: advertiserId,
      filtering: { campaign_ids: campaignIds },
      page_size: boundedInt(campaignIds?.length, 20, 1, 1000),
    })
  },
})

const listAdGroupsAction = createAction({
  name: 'list_ad_groups',
  displayName: 'List Ad Groups',
  description: 'List ad groups for an advertiser, optionally filtered by campaign.',
  requireAuth: true,
  props: {
    advertiserId: Property.ShortText({ displayName: 'Advertiser ID', required: true }),
    campaignId: Property.ShortText({ displayName: 'Campaign ID', description: 'Filter by campaign ID.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { advertiserId, campaignId, page, pageSize } = context.propsValue as unknown as {
      advertiserId: string
      campaignId?: string
      page?: number
      pageSize?: number
    }
    return tiktokAdsRequest(secretTextValue(context.auth, 'TikTok Ads access token'), '/adgroup/get/', 'GET', {
      advertiser_id: advertiserId,
      ...(campaignId ? { filtering: { campaign_ids: [campaignId] } } : {}),
      page: boundedInt(page, 1, 1, 1000),
      page_size: boundedInt(pageSize, 20, 1, 1000),
    })
  },
})

const getAdGroupAction = createAction({
  name: 'get_ad_group',
  displayName: 'Get Ad Group',
  description: 'Get details for specific ad groups by ID.',
  requireAuth: true,
  props: {
    advertiserId: Property.ShortText({ displayName: 'Advertiser ID', required: true }),
    adGroupIds: Property.Array({ displayName: 'Ad Group IDs', required: true }),
  },
  async run(context) {
    const { advertiserId, adGroupIds } = context.propsValue as unknown as { advertiserId: string; adGroupIds: string[] }
    return tiktokAdsRequest(secretTextValue(context.auth, 'TikTok Ads access token'), '/adgroup/get/', 'GET', {
      advertiser_id: advertiserId,
      filtering: { adgroup_ids: adGroupIds },
      page_size: boundedInt(adGroupIds?.length, 20, 1, 1000),
    })
  },
})

const listAdsAction = createAction({
  name: 'list_ads',
  displayName: 'List Ads',
  description: 'List ads for an advertiser, optionally filtered by campaign or ad group.',
  requireAuth: true,
  props: {
    advertiserId: Property.ShortText({ displayName: 'Advertiser ID', required: true }),
    campaignId: Property.ShortText({ displayName: 'Campaign ID', required: false }),
    adGroupId: Property.ShortText({ displayName: 'Ad Group ID', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 20 }),
  },
  async run(context) {
    const { advertiserId, campaignId, adGroupId, page, pageSize } = context.propsValue as unknown as {
      advertiserId: string
      campaignId?: string
      adGroupId?: string
      page?: number
      pageSize?: number
    }
    const filtering: Record<string, string[]> = {}
    if (campaignId) filtering.campaign_ids = [campaignId]
    if (adGroupId) filtering.adgroup_ids = [adGroupId]
    return tiktokAdsRequest(secretTextValue(context.auth, 'TikTok Ads access token'), '/ad/get/', 'GET', {
      advertiser_id: advertiserId,
      ...(Object.keys(filtering).length ? { filtering } : {}),
      page: boundedInt(page, 1, 1, 1000),
      page_size: boundedInt(pageSize, 20, 1, 1000),
    })
  },
})

const getAdReportAction = createAction({
  name: 'get_ad_report',
  displayName: 'Get Ad Report',
  description: 'Get an integrated advertising report with bounded dates, metrics, dimensions, and paging.',
  requireAuth: true,
  props: {
    advertiserId: Property.ShortText({ displayName: 'Advertiser ID', required: true }),
    dataLevel: Property.StaticDropdown({
      displayName: 'Data Level',
      description: 'Granularity of the report data.',
      required: true,
      options: {
        options: [
          { label: 'Advertiser', value: 'AUCTION_ADVERTISER' },
          { label: 'Campaign', value: 'AUCTION_CAMPAIGN' },
          { label: 'Ad Group', value: 'AUCTION_ADGROUP' },
          { label: 'Ad', value: 'AUCTION_AD' },
        ],
      },
    }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD.', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD.', required: true }),
    metrics: Property.Array({ displayName: 'Metrics', description: 'Metrics such as spend, impressions, clicks, ctr, cpc, conversions.', required: true }),
    dimensions: Property.Array({ displayName: 'Dimensions', description: 'Dimensions such as campaign_id, adgroup_id, ad_id, stat_time_day.', required: false }),
    page: Property.Number({ displayName: 'Page', required: false, defaultValue: 1 }),
    pageSize: Property.Number({ displayName: 'Page Size', required: false, defaultValue: 100 }),
  },
  async run(context) {
    const { advertiserId, dataLevel, startDate, endDate, metrics, dimensions, page, pageSize } = context.propsValue as unknown as {
      advertiserId: string
      dataLevel: string
      startDate: string
      endDate: string
      metrics: string[]
      dimensions?: string[]
      page?: number
      pageSize?: number
    }
    return tiktokAdsRequest(secretTextValue(context.auth, 'TikTok Ads access token'), '/report/integrated/get/', 'GET', {
      advertiser_id: advertiserId,
      data_level: dataLevel,
      start_date: startDate,
      end_date: endDate,
      metrics,
      dimensions: dimensions?.length ? dimensions : ['stat_time_day'],
      report_type: 'BASIC',
      page: boundedInt(page, 1, 1, 1000),
      page_size: boundedInt(pageSize, 100, 1, 1000),
    })
  },
})

export const tiktokAds = createPiece({
  displayName: 'TikTok Ads',
  description: 'TikTok advertising campaigns, ad groups, ads, and performance reports',
  logoUrl: 'https://weavz.io/integrations/tiktok-ads.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'Access Token',
    description: 'TikTok API for Business access token.',
    required: true,
  }),
  actions: [
    listCampaignsAction,
    getCampaignAction,
    listAdGroupsAction,
    getAdGroupAction,
    listAdsAction,
    getAdReportAction,
  ],
  triggers: [],
})
