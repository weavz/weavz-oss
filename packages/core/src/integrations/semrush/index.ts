import { createPiece, PieceAuth, createAction, Property } from '@activepieces/pieces-framework'
import { PieceCategory } from '@activepieces/shared'

const BASE_URL = 'https://api.semrush.com'

function parseSemrushResponse(text: string): Record<string, string>[] {
  const lines = text.trim().split('\n')
  if (lines.length < 2) return []
  const headers = lines[0].split(';')
  return lines.slice(1).map(line => {
    const values = line.split(';')
    const row: Record<string, string> = {}
    headers.forEach((header, i) => {
      row[header.trim()] = (values[i] || '').trim()
    })
    return row
  })
}

async function semrushRequest(apiKey: string, params: Record<string, string>): Promise<Record<string, string>[]> {
  const searchParams = new URLSearchParams({ key: apiKey, ...params })
  const response = await fetch(`${BASE_URL}/?${searchParams}`, {
    method: 'GET',
  })
  if (!response.ok) {
    const error = await response.text()
    throw new Error(`SEMrush API error (${response.status}): ${error}`)
  }
  const text = await response.text()
  if (text.startsWith('ERROR')) {
    throw new Error(`SEMrush API error: ${text}`)
  }
  return parseSemrushResponse(text)
}

const getDomainOverviewAction = createAction({
  name: 'get_domain_overview',
  displayName: 'Get Domain Overview',
  description: 'Get an overview of a domain including traffic, keywords, and authority metrics',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', description: 'Domain to analyze (e.g., example.com)', required: true }),
    database: Property.ShortText({ displayName: 'Database', description: 'Regional database code (e.g., us, uk, de)', required: false, defaultValue: 'us' }),
    displayLimit: Property.Number({ displayName: 'Display Limit', required: false, defaultValue: 5 }),
  },
  async run(context) {
    const { domain, database, displayLimit } = context.propsValue as unknown as {
      domain: string; database?: string; displayLimit?: number
    }
    return semrushRequest(context.auth as unknown as string, {
      type: 'domain_ranks',
      domain,
      database: database || 'us',
      display_limit: String(displayLimit ?? 5),
      export_columns: 'Dn,Rk,Or,Ot,Oc,Ad,At,Ac',
    })
  },
})

const getOrganicKeywordsAction = createAction({
  name: 'get_organic_keywords',
  displayName: 'Get Organic Keywords',
  description: 'Get organic search keywords for a domain from SEMrush',
  requireAuth: true,
  props: {
    domain: Property.ShortText({ displayName: 'Domain', required: true }),
    database: Property.ShortText({ displayName: 'Database', required: false, defaultValue: 'us' }),
    displayLimit: Property.Number({ displayName: 'Display Limit', required: false, defaultValue: 50 }),
  },
  async run(context) {
    const { domain, database, displayLimit } = context.propsValue as unknown as {
      domain: string; database?: string; displayLimit?: number
    }
    return semrushRequest(context.auth as unknown as string, {
      type: 'domain_organic',
      domain,
      database: database || 'us',
      display_limit: String(displayLimit ?? 50),
      export_columns: 'Ph,Po,Nq,Cp,Ur,Tr,Tc,Co,Nr',
    })
  },
})

const getBacklinksAction = createAction({
  name: 'get_backlinks',
  displayName: 'Get Backlinks',
  description: 'Get backlinks for a domain from SEMrush',
  requireAuth: true,
  props: {
    target: Property.ShortText({ displayName: 'Target', description: 'Domain or URL to analyze', required: true }),
    displayLimit: Property.Number({ displayName: 'Display Limit', required: false, defaultValue: 50 }),
    targetType: Property.StaticDropdown({
      displayName: 'Target Type',
      required: false,
      defaultValue: 'root_domain',
      options: {
        options: [
          { label: 'Root Domain', value: 'root_domain' },
          { label: 'URL', value: 'url' },
        ],
      },
    }),
  },
  async run(context) {
    const { target, displayLimit, targetType } = context.propsValue as unknown as {
      target: string; displayLimit?: number; targetType?: string
    }
    return semrushRequest(context.auth as unknown as string, {
      type: 'backlinks',
      target,
      target_type: targetType || 'root_domain',
      display_limit: String(displayLimit ?? 50),
      export_columns: 'source_url,source_title,target_url,anchor,external_num,internal_num,first_seen,last_seen',
    })
  },
})

const customApiCallAction = createAction({
  name: 'custom_api_call',
  displayName: 'Custom API Call',
  description: 'Make a custom API call to the SEMrush API with raw query parameters',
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
    path: Property.ShortText({ displayName: 'Path', description: 'Path with query parameters (key param will be added automatically)', required: true }),
    body: Property.Json({ displayName: 'Body', required: false }),
  },
  async run(context) {
    const { method, path, body } = context.propsValue as unknown as { method: string; path: string; body?: Record<string, unknown> }
    const separator = path.includes('?') ? '&' : '?'
    const url = `${BASE_URL}${path}${separator}key=${context.auth as unknown as string}`
    const response = await fetch(url, {
      method,
      ...(body && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    if (!response.ok) {
      const error = await response.text()
      throw new Error(`SEMrush API error (${response.status}): ${error}`)
    }
    const text = await response.text()
    try {
      return JSON.parse(text)
    } catch {
      return parseSemrushResponse(text)
    }
  },
})

export const semrush = createPiece({
  displayName: 'SEMrush',
  description: 'Online marketing platform for SEO, PPC, content marketing, and competitive research',
  logoUrl: 'https://weavz.io/integrations/semrush.svg',
  authors: [],
  categories: [PieceCategory.MARKETING],
  auth: PieceAuth.SecretText({
    displayName: 'API Key',
    description: 'Your SEMrush API key (passed as query parameter)',
    required: true,
  }),
  actions: [getDomainOverviewAction, getOrganicKeywordsAction, getBacklinksAction, customApiCallAction],
  triggers: [],
})
