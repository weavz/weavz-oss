import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://searchconsole.googleapis.com'

function getToken(context: { auth: unknown }): string {
  return (context.auth as { access_token: string }).access_token
}

async function gscRequest(token: string, path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  })
  if (response.status === 204) return { success: true }
  const data = await response.json()
  if (!response.ok) throw new Error(`Google Search Console API error (${response.status}): ${JSON.stringify(data)}`)
  return data
}

const listSitesAction = createAction({
  name: 'list_sites',
  displayName: 'List Sites',
  description: 'List all sites you have access to in Search Console',
  requireAuth: true,
  props: {},
  async run(context) {
    const token = getToken(context)
    return gscRequest(token, '/webmasters/v3/sites')
  },
})

const getSiteAction = createAction({
  name: 'get_site',
  displayName: 'Get Site',
  description: 'Get information about a specific site',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', description: 'The URL of the site (e.g., https://example.com/ or sc-domain:example.com)', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { siteUrl } = context.propsValue as unknown as { siteUrl: string }
    return gscRequest(token, `/webmasters/v3/sites/${encodeURIComponent(siteUrl)}`)
  },
})

const searchAnalyticsQueryAction = createAction({
  name: 'search_analytics_query',
  displayName: 'Search Analytics Query',
  description: 'Query search analytics data for a site',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    startDate: Property.ShortText({ displayName: 'Start Date', description: 'YYYY-MM-DD format', required: true }),
    endDate: Property.ShortText({ displayName: 'End Date', description: 'YYYY-MM-DD format', required: true }),
    dimensions: Property.StaticMultiSelectDropdown({
      displayName: 'Dimensions',
      required: false,
      options: { options: [
        { label: 'Query', value: 'query' },
        { label: 'Page', value: 'page' },
        { label: 'Country', value: 'country' },
        { label: 'Device', value: 'device' },
        { label: 'Search Appearance', value: 'searchAppearance' },
        { label: 'Date', value: 'date' },
      ] },
    }),
    type: Property.StaticDropdown({
      displayName: 'Search Type',
      required: false,
      defaultValue: 'web',
      options: { options: [
        { label: 'Web', value: 'web' },
        { label: 'Image', value: 'image' },
        { label: 'Video', value: 'video' },
        { label: 'News', value: 'news' },
      ] },
    }),
    rowLimit: Property.Number({ displayName: 'Row Limit', required: false, defaultValue: 1000 }),
    startRow: Property.Number({ displayName: 'Start Row', required: false, defaultValue: 0 }),
    dimensionFilterGroups: Property.Json({ displayName: 'Dimension Filter Groups', description: 'JSON array of filter groups', required: false }),
  },
  async run(context) {
    const token = getToken(context)
    const { siteUrl, startDate, endDate, dimensions, type, rowLimit, startRow, dimensionFilterGroups } = context.propsValue as unknown as {
      siteUrl: string; startDate: string; endDate: string; dimensions?: string[]; type?: string; rowLimit?: number; startRow?: number; dimensionFilterGroups?: unknown[]
    }
    const body: Record<string, unknown> = { startDate, endDate }
    if (dimensions && dimensions.length > 0) body.dimensions = dimensions
    if (type) body.type = type
    if (rowLimit !== undefined) body.rowLimit = rowLimit
    if (startRow !== undefined) body.startRow = startRow
    if (dimensionFilterGroups) body.dimensionFilterGroups = dimensionFilterGroups
    return gscRequest(token, `/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, 'POST', body)
  },
})

const listSitemapsAction = createAction({
  name: 'list_sitemaps',
  displayName: 'List Sitemaps',
  description: 'List sitemaps submitted for a site',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { siteUrl } = context.propsValue as unknown as { siteUrl: string }
    return gscRequest(token, `/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/sitemaps`)
  },
})

const submitSitemapAction = createAction({
  name: 'submit_sitemap',
  displayName: 'Submit Sitemap',
  description: 'Submit a sitemap for a site',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    feedpath: Property.ShortText({ displayName: 'Sitemap URL', description: 'Full URL of the sitemap', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { siteUrl, feedpath } = context.propsValue as unknown as { siteUrl: string; feedpath: string }
    await gscRequest(token, `/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/sitemaps/${encodeURIComponent(feedpath)}`, 'PUT')
    return { success: true, siteUrl, feedpath }
  },
})

const deleteSitemapAction = createAction({
  name: 'delete_sitemap',
  displayName: 'Delete Sitemap',
  description: 'Delete a sitemap from a site',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    feedpath: Property.ShortText({ displayName: 'Sitemap URL', required: true }),
  },
  async run(context) {
    const token = getToken(context)
    const { siteUrl, feedpath } = context.propsValue as unknown as { siteUrl: string; feedpath: string }
    await gscRequest(token, `/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/sitemaps/${encodeURIComponent(feedpath)}`, 'DELETE')
    return { success: true, deleted: feedpath }
  },
})

const inspectUrlAction = createAction({
  name: 'inspect_url',
  displayName: 'Inspect URL',
  description: 'Inspect a URL in the Google index',
  requireAuth: true,
  props: {
    siteUrl: Property.ShortText({ displayName: 'Site URL', required: true }),
    inspectionUrl: Property.ShortText({ displayName: 'URL to Inspect', required: true }),
    languageCode: Property.ShortText({ displayName: 'Language Code', required: false, defaultValue: 'en-US' }),
  },
  async run(context) {
    const token = getToken(context)
    const { siteUrl, inspectionUrl, languageCode } = context.propsValue as unknown as {
      siteUrl: string; inspectionUrl: string; languageCode?: string
    }
    return gscRequest(token, '/v1/urlInspection/index:inspect', 'POST', {
      inspectionUrl,
      siteUrl,
      languageCode: languageCode || 'en-US',
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Google Search Console API',
  requireAuth: true,
  props: {
    url: Property.ShortText({ displayName: 'URL', required: true }),
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      defaultValue: 'GET',
      options: { options: [
        { label: 'GET', value: 'GET' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'DELETE', value: 'DELETE' },
      ] },
    }),
    headers: Property.Object({ displayName: 'Headers', required: false }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { url, method, headers, body } = context.propsValue as any
    const token = getToken(context)
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      ...(body && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
    const data = await response.json()
    if (!response.ok) throw new Error(`API error (${response.status}): ${JSON.stringify(data)}`)
    return data
  },
})

export const googleSearchConsole = createPiece({
  displayName: 'Google Search Console',
  description: 'Monitor and manage your site\'s presence in Google Search results',
  logoUrl: 'https://weavz.io/integrations/google-search-console.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.OAuth2({
    displayName: 'Google Account',
    required: true,
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scope: ['https://www.googleapis.com/auth/webmasters'],
    prompt: 'consent',
    extra: { access_type: 'offline' },
  }),
  actions: [
    listSitesAction,
    getSiteAction,
    searchAnalyticsQueryAction,
    listSitemapsAction,
    submitSitemapAction,
    deleteSitemapAction,
    inspectUrlAction,
    customApiCallAction,
  ],
  triggers: [],
})
