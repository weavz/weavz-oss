import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.ahrefs.com/v3'

async function ahrefsRequest(token: string, path: string, method = 'GET', body?: Record<string, unknown>) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    },
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`Ahrefs API error (${response.status}): ${error}`)
  }
  return response.json()
}

const getBacklinksAction = createAction({
  name: 'get_backlinks',
  displayName: 'Get Backlinks',
  description: 'Get backlinks for a target domain or URL from Ahrefs',
  requireAuth: true,
  props: {
    target: Property.ShortText({ displayName: 'Target', description: 'Domain or URL to get backlinks for', required: true }),
    mode: Property.StaticDropdown({
      displayName: 'Mode',
      required: false,
      defaultValue: 'domain',
      options: {
        options: [
          { label: 'Domain', value: 'domain' },
          { label: 'Exact URL', value: 'exact' },
          { label: 'Prefix', value: 'prefix' },
          { label: 'Subdomains', value: 'subdomains' },
        ],
      },
    }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { target, mode, limit } = context.propsValue as unknown as {
      target: string; mode?: string; limit?: number
    }
    const params = new URLSearchParams({
      target,
      mode: mode || 'domain',
      limit: String(limit ?? 50),
      select: 'url_from,url_to,ahrefs_rank,domain_rating_source,anchor,first_seen,last_seen',
    })
    return ahrefsRequest(context.auth as unknown as string, `/site-explorer/all-backlinks?${params}`)
  },
})

const getOrganicKeywordsAction = createAction({
  name: 'get_organic_keywords',
  displayName: 'Get Organic Keywords',
  description: 'Get organic keyword rankings for a domain from Ahrefs',
  requireAuth: true,
  props: {
    target: Property.ShortText({ displayName: 'Target', description: 'Domain to analyze', required: true }),
    country: Property.ShortText({ displayName: 'Country', description: 'Two-letter country code (e.g., us, gb)', required: false, defaultValue: 'us' }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { target, country, limit } = context.propsValue as unknown as {
      target: string; country?: string; limit?: number
    }
    const params = new URLSearchParams({
      target,
      country: country || 'us',
      limit: String(limit ?? 50),
      select: 'keyword,volume,position,url,traffic,difficulty',
    })
    return ahrefsRequest(context.auth as unknown as string, `/site-explorer/organic-keywords?${params}`)
  },
})

const getDomainRatingAction = createAction({
  name: 'get_domain_rating',
  displayName: 'Get Domain Rating',
  description: 'Get the domain rating (DR) for a target domain from Ahrefs',
  requireAuth: true,
  props: {
    target: Property.ShortText({ displayName: 'Target Domain', required: true }),
  },
  async run(context) {
    const { target } = context.propsValue as unknown as { target: string }
    const params = new URLSearchParams({ target })
    return ahrefsRequest(context.auth as unknown as string, `/site-explorer/domain-rating?${params}`)
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the Ahrefs API',
  requireAuth: true,
  props: {
    method: Property.StaticDropdown({
      displayName: 'Method',
      required: true,
      options: {
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
    }),
    path: Property.ShortText({ displayName: 'Path', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    return ahrefsRequest(context.auth as unknown as string, path, method, body ?? undefined)
  },
})

export const ahrefs = createPiece({
  displayName: 'Ahrefs',
  description: 'SEO tools and backlink analysis platform for keyword research and site auditing',
  logoUrl: 'https://weavz.io/integrations/ahrefs.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Token',
    description: 'Your Ahrefs API token (Enterprise plan required)',
    required: true,
  }),
  actions: [getBacklinksAction, getOrganicKeywordsAction, getDomainRatingAction, customApiCallAction],
  triggers: [],
})
